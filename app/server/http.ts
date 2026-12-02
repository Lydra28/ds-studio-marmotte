import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { TokenSetError, proposeSchema } from '../shared/model.js';
import { Store, StudioError } from './store.js';
import { ProjectStore } from './project.js';
import { projectSchema, type Config } from '../shared/project.js';
import { Registry, newProjectSchema, siteNotice, siteOrigin, withRepo, withSite } from './registry.js';
import { cleanSubdir, readPlan, readProjectRepo, readRepoFiles } from './repo-read.js';
import { stillProposed } from '../shared/repo-rewrite.js';
import { Assistant, chatSchema } from './assistant.js';
import { createRepoAgent } from './repo-agent.js';
import { Wall, directionsRequestSchema, imageSchema, linkSchema } from './wall.js';
import { readSite, type ReadSite } from './extract.js';
import { proposeFromInventory } from '../shared/extract.js';
import { acceptVersion, listVersions, readVersion } from './versions.js';
import { clearInbox, handlePlugin, readInbox } from './plugin.js';
import { publishRepoVersion, publishVersion, type GithubOptions } from './github.js';
import { atomicWrite } from './files.js';
import { figmaStatus } from '../../connectors/figma/contract.js';
import { inDesktop, requestDesktop, updateState } from './desktop.js';
import type { AccountClient, AccountStatus } from './account.js';
import type { GithubAuth } from './github-auth.js';
import type { LangStore } from './lang.js';
import { LANGS, t } from '../shared/i18n.js';
import type { RecordInfo } from '../../scripts/runtime.mjs';

const langSchema = z.object({ lang: z.enum(LANGS) }).strict();

// Vue Réglages : ce que l'app sait d'elle-même, sans jamais une valeur de secret.
export interface SettingsInfo {
  version: string;
  appName: string;
  // Dossier des projets (null pour une instance fixe `--project=`).
  projects: string | null;
}
const desktopActionSchema = z
  .object({ action: z.enum(['choose-projects', 'check-update', 'install-update']) })
  .strict();
// Compte DS-Studio depuis Réglages : adresse et mot de passe ne font que passer, jamais gardés ici.
const accountSchema = z
  .object({
    action: z.enum(['signup', 'login', 'forgot', 'reset', 'logout', 'refresh', 'checkout', 'portal', 'link-start', 'link-poll', 'link-cancel']),
    email: z.string().trim().max(200).optional(),
    password: z.string().max(200).optional(),
    code: z.string().trim().max(200).optional(),
    kind: z.enum(['pro', 'credits']).optional(),
    pack: z.enum(['5', '10', '20']).optional(),
  })
  .strict();
// Connexion GitHub depuis Réglages (plan GitHub, G1) : aucun jeton ne passe par le navigateur.
const githubActionSchema = z.object({ action: z.enum(['start', 'cancel', 'logout', 'repos']) }).strict();
// Dépôt du projet (plan GitHub, G3) : rattacher puis lire, ou relire.
const repoActionSchema = z
  .object({
    action: z.enum(['read', 'attach']),
    mode: z.enum(['create', 'attach']).optional(),
    repo: z.string().trim().max(201).optional(),
    base: z.string().trim().max(100).optional(),
    subdir: z.string().trim().max(200).optional(),
  })
  .strict();
// Message posé à la réponse (langue de l'interface), jamais au chargement.
const NO_ACCOUNT: Omit<AccountStatus, 'message'> = {
  status: 'none',
  link: null,
  online: true,
  email: null,
  tier: 'free',
  plan: 'free',
  gifted: false,
  welcome: false,
  subscription: null,
  license: null,
  usage: null,
  catalog: null,
};

export async function createStudioServer(
  options: {
    root: string;
    dev?: boolean;
    // Code d'appairage du plugin Figma ; absent : routes du plugin fermées.
    pluginCode?: string;
    // Accès GitHub de la PR (jeton, fetch simulé en test) ; par défaut la connexion de l'app.
    github?: GithubOptions;
    // Port du relais « Site en direct » (site-relay.ts) ; absent : pas de site.
    relayPort?: number;
    control?: { record: RecordInfo; stop: () => void };
    settings?: SettingsInfo;
    // Compte DS-Studio de l'app (session, licence, relais) ; absent : panneaux indisponibles.
    account?: AccountClient;
    // Lecture des styles d'un site (lot 5) ; absent : Chromium local (extract.ts).
    extract?: ReadSite;
    // Connexion GitHub de l'app (plan GitHub, G1) ; absente : section GitHub indisponible.
    githubAuth?: GithubAuth;
    // Langue de l'interface (version anglaise) ; absente : français, non modifiable.
    lang?: LangStore;
  } & (
    | { registry: Registry }
    | { store: Store; projectDir: string; config: Config }
  ),
) {
  const { root } = options;
  // Une instance fixe (tests, --project=) reste servie comme un registre d'un seul projet.
  const registry =
    'registry' in options
      ? options.registry
      : Registry.single({
          slug: 'projet',
          dir: options.projectDir,
          config: options.config,
          store: options.store,
          brief: new ProjectStore(options.store.directory),
          assistant: new Assistant(options.store.directory, {}),
          wall: new Wall(options.store.directory, {}),
        });
  const csrf = randomBytes(32).toString('hex');
  // G6 : aperçus de l'envoi à l'agent en attente de confirmation (mémoire seule).
  const repoAgent = createRepoAgent();
  // Accès GitHub de la PR : options de test, sinon la connexion de l'app (G5).
  const githubAccess = async (): Promise<GithubOptions> => {
    if (options.github) return options.github;
    if (!options.githubAuth) return {};
    try {
      return await options.githubAuth.publishOptions();
    } catch {
      return {};
    }
  };
  const githubConnected = () => !!options.github?.token || options.githubAuth?.status().status === 'connected';
  // Version acceptée → pull request sur le code du projet ; un échec GitHub
  // n'annule jamais l'acceptation, il est rendu avec la version.
  const publish = async (projectDir: string, dataDir: string, config: Config, revision: number) => {
    if (!config.github) return null;
    try {
      const v = await readVersion(projectDir, revision);
      const access = await githubAccess();
      const version = { project: config.name, revision, hash: v.hash, set: v.set };
      let result;
      if (config.github.source === 'repo') {
        const plan = await readPlan(dataDir);
        if (!plan) throw new StudioError(t('server.http.readRepoFirst'), 409);
        const auth = options.githubAuth;
        const target = config.github;
        // Versions acceptées depuis la lecture (celle-ci comprise) : une clé
        // proposée qui y est passée puis a été retirée bloque comme un retrait.
        const since = [];
        for (const s of await listVersions(projectDir))
          if (s.acceptedAt >= plan.date) since.push({ acceptedAt: s.acceptedAt, set: (await readVersion(projectDir, s.revision)).set });
        plan.proposed = stillProposed(plan.proposed, plan.date, since);
        result = await publishRepoVersion(access, target, version, plan, async (sha) => {
          if (!auth) throw new StudioError(t('server.http.githubUnavailable'), 409);
          return new Map((await readRepoFiles(auth, target.repo, sha, target.subdir)).map((f) => [f.path, f.text]));
        });
      } else result = await publishVersion(access, config.github, version);
      await atomicWrite(
        path.join(projectDir, 'versions', `v${revision}.github.json`),
        JSON.stringify({ date: new Date().toISOString(), repo: config.github.repo, ...result }, null, 2) + '\n',
      );
      return result;
    } catch (e) {
      return { status: 'error' as const, message: (e as Error).message };
    }
  };
  const vite = options.dev
    ? await (
        await import('vite')
      ).createServer({
        root,
        server: { middlewareMode: true, host: '127.0.0.1' },
        appType: 'spa',
      })
    : null;
  const server = http.createServer(async (req, res) => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const origin = `http://127.0.0.1:${port}`;
    const send = (status: number, value: unknown) => {
      if (!res.destroyed) {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
        });
        res.end(JSON.stringify(value));
      }
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'${options.dev ? ' ws://127.0.0.1:*' : ''}; frame-src 'self'${options.relayPort ? ` http://*.localhost:${options.relayPort}` : ''}; frame-ancestors 'self'; base-uri 'none'; form-action 'self'`,
    );
    try {
      // Plugin Figma : origine `null`, protégé par son code d'appairage (plugin.ts).
      // Figma refuse une adresse IP dans le manifeste : le plugin passe par
      // `localhost`, accepté pour ces routes seulement.
      const pluginUrl = new URL(req.url ?? '/', origin);
      const pluginRoute = pluginUrl.pathname.startsWith('/api/plugin/');
      if (req.headers.host !== `127.0.0.1:${port}` && !(pluginRoute && req.headers.host === `localhost:${port}`))
        throw new StudioError(
          t('server.http.hostRefused'),
          403,
        );
      if (pluginRoute)
        return await handlePlugin(req, res, pluginUrl, { registry, code: options.pluginCode ?? null, send });
      if (req.headers.origin && req.headers.origin !== origin)
        throw new StudioError(t('server.http.originRefused'), 403);
      if (req.headers['sec-fetch-site'] === 'cross-site')
        throw new StudioError(t('server.http.crossSite'), 403);
      const url = new URL(req.url ?? '/', origin);
      if (url.pathname.startsWith('/_studio/')) {
        const control = options.control;
        if (
          !control ||
          req.headers['x-studio-control'] !== control.record.token
        )
          throw new StudioError(t('server.http.controlRefused'), 403);
        const { token: _token, ...identity } = control.record;
        if (url.pathname === '/_studio/health' && req.method === 'GET')
          return send(200, identity);
        if (url.pathname === '/_studio/stop' && req.method === 'POST') {
          send(200, identity);
          setImmediate(control.stop);
          return;
        }
        throw new StudioError(t('server.http.unknownRoute'), 404);
      }
      if (url.pathname.startsWith('/api/')) {
        // Projet visé : en-tête X-DS-Project (ou ?project= pour une image), sinon le projet par défaut.
        const header = req.headers['x-ds-project'] ?? url.searchParams.get('project') ?? undefined;
        const instance = () => registry.get(typeof header === 'string' ? header : undefined);
        if (req.method === 'GET') {
          if (url.pathname === '/api/bootstrap')
            return send(200, {
              csrf,
              figma: figmaStatus,
              multi: registry.multi,
              fallback: registry.fallback,
              plugin: options.pluginCode ?? null,
              github: githubConnected(),
              relay: options.relayPort ?? null,
              desktop: inDesktop,
            });
          if (url.pathname === '/api/projects') return send(200, await registry.list());
          if (url.pathname === '/api/account') return send(200, options.account?.status() ?? { ...NO_ACCOUNT, message: t('server.http.accountUnavailable') });
          if (url.pathname === '/api/github') {
            if (!options.githubAuth) throw new StudioError(t('server.http.githubUnavailable'), 409);
            return send(200, options.githubAuth.status());
          }
          if (url.pathname === '/api/lang') return send(200, { lang: options.lang?.get() ?? 'fr' });
          if (url.pathname === '/api/settings')
            return send(200, {
              desktop: inDesktop,
              app: { name: options.settings?.appName ?? 'DS-Studio', version: options.settings?.version ?? '0.0.0' },
              projects: options.settings?.projects ?? null,
              update: updateState(),
              services: {
                assistant: options.account?.enabled().enabled ?? false,
                github: githubConnected(),
                relay: !!options.relayPort,
                plugin: !!options.pluginCode,
              },
            });
          const { store, dir: projectDir, config, brief: project, assistant, wall } = await instance();
          if (url.pathname === '/api/config') return send(200, config);
          if (url.pathname === '/api/wall') return send(200, { ...(await wall.read()), enabled: assistant.status.enabled, reason: assistant.status.reason });
          if (url.pathname === '/api/wall/file') {
            const file = await wall.file(z.string().uuid().parse(url.searchParams.get('id')));
            res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'private, max-age=3600' });
            res.end(file.data);
            return;
          }
          if (url.pathname === '/api/assistant')
            return send(200, { ...assistant.status, messages: await assistant.history() });
          if (url.pathname === '/api/inbox') return send(200, await readInbox(store.directory));
          if (url.pathname === '/api/versions')
            return send(200, await listVersions(projectDir));
          if (url.pathname === '/api/version') {
            const revision = Number(z.string().regex(/^\d{1,9}$/).parse(url.searchParams.get('revision')));
            return send(200, await readVersion(projectDir, revision));
          }
          if (url.pathname === '/api/project')
            return send(200, await project.read());
          if (url.pathname === '/api/repo/plan') {
            // Panneau « Dépôt » : dernière lecture, sans le détail des occurrences.
            const plan = await readPlan(store.directory);
            if (!plan) return send(200, null);
            const files = new Map<string, number>();
            for (const e of plan.entries) files.set(e.file, (files.get(e.file) ?? 0) + 1);
            const { entries, tokens, ...rest } = plan;
            return send(200, {
              ...rest,
              tokenCount: tokens.length,
              entryCount: entries.length,
              files: [...files].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([file, count]) => ({ file, count })),
            });
          }
          if (url.pathname === '/api/state') return send(200, store.snapshot());
          if (url.pathname === '/api/export')
            return send(200, store.snapshot().set);
          throw new StudioError(t('server.http.unknownRoute'), 404);
        }
        if (req.method !== 'POST')
          throw new StudioError(t('server.http.methodNotAllowed'), 405);
        if (req.headers['x-ds-studio'] !== csrf)
          throw new StudioError(
            t('server.http.sessionMissing'),
            403,
            'session',
          );
        if (!req.headers['content-type']?.startsWith('application/json'))
          throw new StudioError(t('server.http.jsonRequired'), 415);
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          const max =
            url.pathname === '/api/wall/image' ? 5_200_000 : url.pathname === '/api/proposals' ? 512_000 : 128_000;
          if (size > max)
            throw new StudioError(t('server.http.tooLarge'), 413);
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          throw new StudioError(t('server.http.jsonInvalid'));
        }
        if (url.pathname === '/api/lang') {
          if (!options.lang) throw new StudioError(t('server.http.langLocked'), 409);
          await options.lang.set(langSchema.parse(body).lang);
          return send(200, { lang: options.lang.get() });
        }
        if (url.pathname === '/api/projects') {
          const p = newProjectSchema.parse(body);
          // `notice` : adresse du site donnée mais écartée du Site en direct (http://).
          return send(200, { slug: await registry.create(p), notice: siteNotice(p.siteUrl) });
        }
        if (url.pathname === '/api/desktop') {
          // Réglages : l'app Electron exécute (dialogue de dossier, mise à jour) ; hors de l'app, rien.
          if (!inDesktop) throw new StudioError(t('server.http.desktopOnly'), 409);
          requestDesktop(desktopActionSchema.parse(body).action);
          return send(200, { ok: true });
        }
        if (url.pathname === '/api/account') {
          const a = options.account;
          if (!a) throw new StudioError(t('server.http.accountUnavailable'), 409);
          const b = accountSchema.parse(body);
          const need = (value: string | undefined, missing: 'server.http.missingEmail' | 'server.http.missingPassword' | 'server.http.missingCode') => {
            if (!value) throw new StudioError(t(missing));
            return value;
          };
          let message: string | null = null;
          let url: string | null = null;
          if (b.action === 'signup') message = await a.signup(need(b.email, 'server.http.missingEmail'), need(b.password, 'server.http.missingPassword'));
          else if (b.action === 'login') await a.login(need(b.email, 'server.http.missingEmail'), need(b.password, 'server.http.missingPassword'));
          else if (b.action === 'forgot') message = await a.forgot(need(b.email, 'server.http.missingEmail'));
          else if (b.action === 'reset') message = await a.reset(need(b.code, 'server.http.missingCode'), need(b.password, 'server.http.missingPassword'));
          else if (b.action === 'logout') await a.logout();
          else if (b.action === 'checkout') url = (await a.checkout(b.kind ?? 'credits', b.pack)).url;
          else if (b.action === 'portal') url = (await a.portal()).url;
          else if (b.action === 'link-start') await a.linkStart();
          else if (b.action === 'link-poll') await a.linkPoll();
          else if (b.action === 'link-cancel') a.linkCancel();
          else await a.refresh();
          return send(200, { ok: true, message, url, account: a.status() });
        }
        if (url.pathname === '/api/github') {
          const g = options.githubAuth;
          if (!g) throw new StudioError(t('server.http.githubUnavailable'), 409);
          const { action } = githubActionSchema.parse(body);
          if (action === 'repos') return send(200, { ok: true, repos: await g.repos(), github: g.status() });
          if (action === 'start') await g.start();
          else if (action === 'cancel') g.cancel();
          else await g.logout();
          return send(200, { ok: true, github: g.status() });
        }
        const { store, dir: projectDir, config, brief: project, assistant, wall } = await instance();
        if (url.pathname === '/api/wall/image') return send(200, await wall.addImage(imageSchema.parse(body)));
        if (url.pathname === '/api/wall/link') return send(200, await wall.addLink(linkSchema.parse(body).url));
        if (url.pathname === '/api/wall/remove') {
          await wall.remove(z.object({ id: z.string().uuid() }).strict().parse(body).id);
          return send(200, await wall.read());
        }
        if (url.pathname === '/api/wall/directions')
          return send(
            200,
            await wall.directions(directionsRequestSchema.parse(body), {
              project: (await project.read()).project,
              name: config.name,
              set: store.snapshot().set,
            }),
          );
        if (url.pathname === '/api/assistant/chat') {
          const b = chatSchema.parse(body);
          const messages = await assistant.chat(b.message, {
            project: (await project.read()).project,
            name: config.name,
            set: store.snapshot().set,
          });
          return send(200, { messages });
        }
        if (url.pathname === '/api/assistant/reset') {
          await assistant.reset();
          return send(200, { messages: [] });
        }
        if (url.pathname === '/api/project') {
          const b = z
            .object({ base: z.string().max(64), project: projectSchema })
            .strict()
            .parse(body);
          return send(200, await project.save(b.base, b.project));
        }
        if (url.pathname === '/api/extract') {
          // Lot 5 : styles du site lus sur le poste, proposition sur le jeu
          // enregistré ; rien n'est écrit, le client met en brouillon.
          const inventory = await readSite(linkSchema.parse(body).url, options.extract);
          return send(200, { inventory, ...proposeFromInventory(inventory, store.snapshot().set) });
        }
        if (url.pathname === '/api/site') {
          // Adresse du Site en direct d'un projet existant : même règle qu'à la création.
          const site = siteOrigin(z.object({ url: z.string().max(500) }).strict().parse(body).url);
          return send(200, await registry.updateConfig(typeof header === 'string' ? header : undefined, (c) => withSite(c, site)));
        }
        if (url.pathname === '/api/repo') {
          // G3 : archive lue en mémoire, proposition sur le jeu enregistré et
          // plan de remplacement écrits ; le client met en brouillon.
          const g = options.githubAuth;
          if (!g) throw new StudioError(t('server.http.githubUnavailable'), 409);
          const b = repoActionSchema.parse(body);
          await g.token();
          let current = config;
          if (b.action === 'attach') {
            if (!b.repo) throw new StudioError(t('server.http.repoMissing'));
            const subdir = cleanSubdir(b.subdir);
            current = await registry.updateConfig(typeof header === 'string' ? header : undefined, (c) => withRepo(c, b.repo!, b.base ?? '', subdir));
          }
          if (!current.github) throw new StudioError(t('server.http.noRepo'), 409);
          const snapshot = store.snapshot();
          const mode = b.mode === 'create' && snapshot.revision === 0 ? 'create' : 'attach';
          return send(200, { config: current, mode, ...(await readProjectRepo(g, store.directory, current.github, snapshot.set, mode)) });
        }
        if (url.pathname === '/api/repo/agent/preview') {
          // G6, écran de consentement : extraits exacts qui partiraient, rien n'est envoyé.
          const g = options.githubAuth;
          if (!g) throw new StudioError(t('server.http.githubUnavailable'), 409);
          await g.token();
          if (!assistant.status.enabled && assistant.status.reason === 'account')
            throw new StudioError(t('server.http.agentSignin'), 503);
          const plan = await readPlan(store.directory);
          if (!plan || !config.github || plan.repo !== config.github.repo)
            throw new StudioError(t('server.http.agentReadFirst'), 409);
          // Branche lue (le commit du plan n'est qu'un préfixe) : ligne changée depuis, sans la valeur → jamais envoyée.
          const files = new Map((await readRepoFiles(g, plan.repo, plan.ref, plan.subdir)).map((f) => [f.path, f.text]));
          return send(200, repoAgent.preview(store.directory, plan, files));
        }
        if (url.pathname === '/api/repo/agent/send') {
          // G6 : envoi confirmé de l'aperçu montré, une seule fois ; sortie en brouillon côté client.
          const { nonce } = z.object({ nonce: z.string().min(16).max(64) }).strict().parse(body);
          // Réservé à Pro comme l'aperçu (abonnement résilié entre les deux : refusé).
          if (!options.githubAuth?.status().pro) throw new StudioError(t('server.http.agentPro'), 402);
          return send(200, await repoAgent.send(store.directory, nonce, store.snapshot().set, (b) => assistant.relay(b)));
        }
        if (url.pathname === '/api/proposals') {
          const b = proposeSchema.parse(body);
          return send(200, store.propose(b.revision, b.changes));
        }
        if (url.pathname === '/api/inbox/clear') {
          await clearInbox(store.directory);
          return send(200, null);
        }
        if (url.pathname === '/api/import') {
          const b = z
            .object({
              revision: z.number().int().nonnegative(),
              tokens: z.unknown(),
            })
            .strict()
            .parse(body);
          return send(200, store.proposeImport(b.revision, b.tokens));
        }
        if (url.pathname === '/api/undo') {
          const b = z
            .object({
              revision: z.number().int().nonnegative(),
              id: z.string().uuid(),
            })
            .strict()
            .parse(body);
          return send(200, store.proposeUndo(b.revision, b.id));
        }
        if (url.pathname === '/api/commit') {
          const b = z.object({ id: z.string().uuid() }).strict().parse(body);
          return send(200, await store.commit(b.id));
        }
        if (url.pathname === '/api/accept') {
          const b = z
            .object({ revision: z.number().int().nonnegative() })
            .strict()
            .parse(body);
          await store.flush();
          const version = await acceptVersion(projectDir, config, store.snapshot(), b.revision);
          return send(200, { ...version, github: await publish(projectDir, store.directory, config, version.revision) });
        }
        if (url.pathname === '/api/github/publish') {
          const b = z.object({ revision: z.number().int().nonnegative() }).strict().parse(body);
          if (!config.github) throw new StudioError(t('server.http.noGithubRepo'), 409);
          return send(200, await publish(projectDir, store.directory, config, b.revision));
        }
        throw new StudioError(t('server.http.unknownRoute'), 404);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD')
        throw new StudioError(t('server.http.methodNotAllowed'), 405);
      if (vite) {
        const allowed = [
          '/app/client/',
          '/app/shared/',
          '/node_modules/',
          '/@vite/',
          '/@id/',
        ];
        if (
          url.pathname !== '/' &&
          url.pathname !== '/index.html' &&
          !allowed.some((prefix) => url.pathname.startsWith(prefix))
        )
          throw new StudioError(t('server.http.privateSource'), 403);
        vite.middlewares(req, res);
        return;
      }
      const pathname = decodeURIComponent(url.pathname);
      if (pathname.includes('..') || pathname.includes('\\'))
        throw new StudioError(t('server.http.pathRefused'), 403);
      let file: string;
      if (pathname.startsWith('/assets/'))
        file = path.join(root, 'dist', pathname);
      else if (pathname === '/' || pathname === '/index.html')
        file = path.join(root, 'dist', 'index.html');
      else throw new StudioError(t('server.http.fileNotFound'), 404);
      const data = await fs.readFile(file);
      const ext = path.extname(file);
      res.setHeader(
        'Content-Type',
        (
          {
            '.html': 'text/html; charset=utf-8',
            '.js': 'text/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.svg': 'image/svg+xml',
            '.woff2': 'font/woff2',
          } as Record<string, string>
        )[ext] ?? 'application/octet-stream',
      );
      res.end(data);
    } catch (error) {
      if (error instanceof z.ZodError)
        return send(400, {
          error: t('server.http.invalidData', {
            issues: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
          }),
        });
      if (error instanceof StudioError)
        return send(error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return send(404, {
          error: t('server.http.buildMissing'),
        });
      return send(500, { error: urlSafeMessage(error) });
    }
  });
  server.requestTimeout = 15000;
  let closing: Promise<void> | undefined;
  server.headersTimeout = 10000;
  return {
    server,
    close: () =>
      (closing ??= (async () => {
        const closed = new Promise<void>((resolve, reject) =>
          server.close((e) => (e ? reject(e) : resolve())),
        );
        // Un onglet peut retenir un socket (requête inachevée, préconnexion) :
        // server.close() attendrait requestTimeout et l'arrêt dépasserait les
        // 10 s accordées par le lanceur (Ubuntu en CI, 2026-10-30). Au-delà de
        // 2 s, les connexions restantes sont coupées ; l'onglet renouvelle sa
        // session sur le serveur suivant.
        const cutoff = setTimeout(() => server.closeAllConnections(), 2000);
        try {
          await closed;
        } finally {
          clearTimeout(cutoff);
        }
        await vite?.close();
      })()),
  };
}
function urlSafeMessage(error: unknown) {
  // Seuls les messages métier connus remontent, jamais de stack.
  // Messages du jeu de tokens (model.ts), reconnus à leur classe, jamais au texte.
  if (error instanceof TokenSetError) return error.message;
  return t('server.http.failed');
}
