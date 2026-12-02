// Langue de l'interface (version anglaise) : clé `lang` de `settings.json`
// dans le dossier des réglages, le même fichier que celui de l'app Electron
// (dossier des projets). Electron la pose au premier lancement d'après la
// langue du système (desktop/main.mjs) ; une installation antérieure n'en a
// pas et reste en français. Hors de l'app : DS_STUDIO_LANG, sinon français.
// Écriture : relu puis fusionné, pour ne jamais perdre une autre clé.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isLang, setLang, type Lang } from '../shared/i18n.js';
import { atomicWrite } from './files.js';

export interface LangStore {
  get(): Lang;
  set(lang: Lang): Promise<void>;
}

// Absent : vide. Illisible (écriture d'Electron en cours, fichier abîmé) :
// erreur, pour ne jamais réécrire le fichier sans ses autres clés (dossier
// des projets).
async function readSettings(file: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('settings.json illisible.');
  return parsed as Record<string, unknown>;
}

export async function openLang(dir: string, fallback = process.env.DS_STUDIO_LANG): Promise<LangStore> {
  const file = path.join(dir, 'settings.json');
  const stored = (await readSettings(file).catch(() => ({}) as Record<string, unknown>)).lang;
  let lang: Lang = isLang(stored) ? stored : isLang(fallback) ? fallback : 'fr';
  setLang(lang);
  let queue: Promise<void> = Promise.resolve();
  return {
    get: () => lang,
    async set(next) {
      // Deux choix rapprochés : écrits l'un après l'autre, jamais mêlés.
      const write = queue.then(async () => {
        await fs.mkdir(dir, { recursive: true });
        await atomicWrite(file, JSON.stringify({ ...(await readSettings(file)), lang: next }, null, 2));
        lang = next;
        setLang(next);
      });
      queue = write.catch(() => {});
      await write;
    },
  };
}
