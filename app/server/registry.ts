import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isV1Tokens, migrateV1Tokens, resolve, tokenSetSchema, type TokenSet } from '../shared/model.js';
import { configSchema, figmaFileKey, type Config } from '../shared/project.js';
import { componentsSchema } from '../shared/components.js';
import { Store, StudioError } from './store.js';
import { getLang, t, type AppKey } from '../shared/i18n.js';
import { ProjectStore } from './project.js';
import { atomicWrite } from './files.js';
import { listVersions } from './versions.js';
import { Assistant, type AssistantOptions } from './assistant.js';
import { Wall, publicUrl } from './wall.js';

// Une instance = un dossier projet : seed, configuration, versions acceptées,
// et ses données privées dans `.ds-studio/` (état, journal, brief).
export interface Instance {
  slug: string;
  dir: string;
  config: Config;
  store: Store;
  brief: ProjectStore;
  assistant: Assistant;
  wall: Wall;
}
export interface ProjectSummary {
  slug: string;
  name: string;
  revision: number;
  accepted: number | null;
  updatedAt: string;
  versions: number;
  cover: Cover;
}
// Couverture de la carte d'accueil : quelques tokens résolus du jeu enregistré.
export interface Cover {
  canvas: string | null;
  surface: string | null;
  brand: string | null;
  accent: string | null;
  text: string | null;
  onBrand: string | null;
  font: string | null;
  palette: string[];
}
const pick = (set: TokenSet, key: string) => {
  try {
    return set.tokens[key] ? String(resolve(set, key)) : null;
  } catch {
    return null;
  }
};
export function coverOf(set: TokenSet): Cover {
  const colors = Object.entries(set.tokens)
    .filter(([, t]) => t.$type === 'color' && t.$collection === 'primitives')
    .map(([key]) => pick(set, key))
    .filter((c): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c));
  // Nuancier : huit teintes réparties sur les primitives, sans doublon.
  const unique = [...new Set(colors)];
  const step = Math.max(1, unique.length / 8);
  return {
    canvas: pick(set, 'bg/canvas'),
    surface: pick(set, 'bg/surface'),
    brand: pick(set, 'bg/brand'),
    accent: pick(set, 'bg/accent') ?? pick(set, 'text/brand'),
    text: pick(set, 'text/primary'),
    onBrand: pick(set, 'text/on-brand'),
    font: pick(set, 'font/family/base'),
    palette: Array.from({ length: Math.min(8, unique.length) }, (_, i) => unique[Math.floor(i * step)]),
  };
}
export const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
export const newProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    doctrine: z.string().trim().max(8000).default(''),
    ideas: z.string().trim().max(4000).default(''),
    figmaUrl: z.string().trim().max(500).default(''),
    // Lot 5 : « Nouveau projet depuis un site ». L'origine https devient le
    // Site en direct du projet ; la lecture des styles est lancée ensuite par
    // le client (`POST /api/extract`).
    siteUrl: z.string().trim().max(500).default(''),
    // Plan GitHub, G3 : « Nouveau projet depuis un dépôt » (owner/repo, branche,
    // sous-dossier) ; la lecture est lancée ensuite par le client (`POST /api/repo`).
    repo: z.string().trim().max(201).default(''),
    base: z.string().trim().max(100).default(''),
    subdir: z.string().trim().max(200).default(''),
  })
  .strict();

// Site en direct : origine https seule, à la création comme pour un projet
// existant. Une adresse en http:// n'est jamais retenue (le relais ne sert que
// du https) ; elle reste utilisable pour lire les styles du site.
export const siteHttp = () => t('server.registry.siteHttp');
export function siteOrigin(raw: string) {
  let url: URL;
  try {
    url = new URL(publicUrl(raw.trim()));
  } catch (e) {
    throw e instanceof StudioError ? e : new StudioError(t('server.registry.siteExpected'));
  }
  if (url.protocol !== 'https:') throw new StudioError(siteHttp());
  return url.origin + '/';
}
// Message de la création quand l'adresse donnée n'ouvre pas le Site en direct.
export function siteNotice(raw: string) {
  if (!raw.trim()) return null;
  try {
    siteOrigin(raw);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
// Adresse du site posée ou changée : pages gardées si c'est le même site.
export function withSite(config: Config, url: string): Config {
  const same = config.site && new URL(config.site.url).origin === new URL(url).origin ? config.site : null;
  return configSchema.parse({ ...config, site: { url, pages: same?.pages ?? ['/'] } });
}

// Dépôt rattaché à un projet : réglages d'export gardés si c'est le même dépôt.
export function withRepo(config: Config, repo: string, base: string, subdir: string | null): Config {
  const same = config.github?.repo.toLowerCase() === repo.toLowerCase() ? config.github : null;
  return configSchema.parse({
    ...config,
    github: {
      ...(same ?? { dir: '.', rename: {}, entry: null }),
      repo,
      base: base || same?.base || 'main',
      source: 'repo',
      subdir,
    },
  });
}

const readJson = (file: string) =>
  fs
    .readFile(file, 'utf8')
    .then(JSON.parse)
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return undefined;
      throw e;
    });

export async function openInstance(
  slug: string,
  dir: string,
  dataDir: string,
  assistant: AssistantOptions = {},
): Promise<Instance> {
  const rawSeed = await readJson(path.join(dir, 'design-system.tokens.json'));
  if (!rawSeed) throw new StudioError(t('server.registry.noSeed'), 500);
  const seed = isV1Tokens(rawSeed) ? migrateV1Tokens(rawSeed) : tokenSetSchema.parse(rawSeed);
  // Fiches de départ du projet, facultatives.
  const rawComponents = await readJson(path.join(dir, 'components.json'));
  if (rawComponents) seed.components = componentsSchema.parse(rawComponents);
  const config = configSchema.parse(
    (await readJson(path.join(dir, 'project.config.json'))) ?? { name: 'Lisière (exemple)' }, // i18n-ignore : nom du projet d'exemple (contenu)
  );
  const store = new Store(dataDir, seed);
  await store.init();
  return {
    slug,
    dir,
    config,
    store,
    brief: new ProjectStore(dataDir),
    assistant: new Assistant(dataDir, assistant),
    wall: new Wall(dataDir, assistant),
  };
}

export const slugify = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'projet';

// Projets d'un dossier (`projects/`) ouverts à la demande, ou une seule instance
// fixe (`--project=`, tests) : la création est alors refusée.
export class Registry {
  private open = new Map<string, Promise<Instance>>();
  private constructor(
    private projectsDir: string | null,
    private template: string | null,
    readonly fallback: string,
    private assistant: AssistantOptions = {},
  ) {}
  static single(instance: Instance) {
    const r = new Registry(null, null, instance.slug);
    r.open.set(instance.slug, Promise.resolve(instance));
    return r;
  }
  static folder(projectsDir: string, template: string, fallback = 'marmotte', assistant?: AssistantOptions) {
    return new Registry(projectsDir, template, fallback, assistant);
  }
  get multi() {
    return this.projectsDir !== null;
  }
  private async slugs() {
    if (!this.projectsDir) return [...this.open.keys()];
    const entries = await fs.readdir(this.projectsDir, { withFileTypes: true });
    const found: string[] = [];
    for (const e of entries)
      if (
        e.isDirectory() &&
        slugSchema.safeParse(e.name).success &&
        (await fs.stat(path.join(this.projectsDir, e.name, 'design-system.tokens.json')).catch(() => null))
      )
        found.push(e.name);
    return found.sort();
  }
  async get(slug?: string) {
    const target = slug ?? this.fallback;
    if (!slugSchema.safeParse(target).success) throw new StudioError(t('server.registry.badProject'), 400);
    const cached = this.open.get(target);
    if (cached) return cached;
    if (!this.projectsDir || !(await this.slugs()).includes(target))
      throw new StudioError(t('server.registry.projectNotFound'), 404);
    const dir = path.join(this.projectsDir, target);
    const opening = openInstance(target, dir, path.join(dir, '.ds-studio'), this.assistant);
    this.open.set(target, opening);
    opening.catch(() => this.open.delete(target));
    return opening;
  }
  async list(): Promise<ProjectSummary[]> {
    const out: ProjectSummary[] = [];
    for (const slug of await this.slugs()) {
      try {
        const i = await this.get(slug);
        const versions = await listVersions(i.dir);
        const s = i.store.snapshot();
        out.push({
          slug,
          name: i.config.name,
          revision: s.revision,
          accepted: versions.length ? Math.max(...versions.map((v) => v.revision)) : null,
          updatedAt: s.history.at(-1)?.date ?? '',
          versions: versions.length,
          cover: coverOf(s.set),
        });
      } catch {
        // Projet illisible : il reste sur disque, intact, mais n'est pas listé.
      }
    }
    return out;
  }
  async create(input: z.input<typeof newProjectSchema>) {
    if (!this.projectsDir || !this.template)
      throw new StudioError(t('server.registry.createUnavailable'), 403);
    const p = newProjectSchema.parse(input);
    const fileKey = p.figmaUrl ? figmaFileKey(p.figmaUrl) : null;
    if (p.figmaUrl && !fileKey)
      throw new StudioError(t('server.registry.figmaExpected'));
    let site: URL | null = null;
    if (p.siteUrl) {
      try {
        site = new URL(publicUrl(p.siteUrl));
      } catch (e) {
        throw e instanceof StudioError ? e : new StudioError(t('server.registry.siteExpected'));
      }
    }
    const taken = new Set(await this.slugs());
    const base = slugify(p.name);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
    const dir = path.join(this.projectsDir, slug);
    await fs.mkdir(dir, { recursive: false });
    let config: Config = configSchema.parse({
      name: p.name,
      figma: fileKey ? { fileKey, page: 'DS-Studio · Foundations', protectedPages: [] } : null,
      github: null,
      site: site?.protocol === 'https:' ? { url: site.origin + '/', pages: ['/'] } : null,
    });
    if (p.repo) {
      try {
        config = withRepo(config, p.repo, p.base, p.subdir || null);
      } catch {
        throw new StudioError(t('server.registry.repoExpected'));
      }
    }
    await atomicWrite(path.join(dir, 'project.config.json'), JSON.stringify(config, null, 2) + '\n');
    await this.copyTemplate(path.join(dir, 'design-system.tokens.json'));
    const instance = await this.get(slug);
    const brief = await instance.brief.read();
    await instance.brief.save(brief.base, {
      ...brief.project,
      name: p.name,
      doctrine: p.doctrine,
      ideas: p.ideas,
      figmaUrl: p.figmaUrl,
    });
    return slug;
  }
  // Projet vierge : en français, le modèle copié tel quel ; sinon, ses
  // descriptions de tokens traduites (clés `server.registry.blank.<token>`),
  // une description sans clé reste telle quelle.
  private async copyTemplate(target: string) {
    if (getLang() === 'fr') return fs.copyFile(this.template!, target);
    const set = JSON.parse(await fs.readFile(this.template!, 'utf8')) as { tokens: Record<string, { $description?: string }> };
    for (const [name, token] of Object.entries(set.tokens)) {
      const key = `server.registry.blank.${name}` as AppKey;
      if (token.$description && t(key) !== key) token.$description = t(key);
    }
    await atomicWrite(target, JSON.stringify(set, null, 2) + '\n');
  }
  // Configuration d'un projet ouvert, réécrite sur disque puis en mémoire.
  async updateConfig(slug: string | undefined, update: (config: Config) => Config) {
    const instance = await this.get(slug);
    const next = configSchema.parse(update(instance.config));
    await atomicWrite(path.join(instance.dir, 'project.config.json'), JSON.stringify(next, null, 2) + '\n');
    instance.config = next;
    return next;
  }
  async flush() {
    for (const opening of this.open.values()) await (await opening).store.flush();
  }
}
