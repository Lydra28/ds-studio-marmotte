import { readFileSync } from 'node:fs';

// Données du site lues au build : adresse de l'API, base des
// téléchargements, catalogue des prix (GET /v1/billing/catalog, seule
// source des montants, server/billing.ts). Prix changés : redéployer le site.
export const API = (import.meta.env.PUBLIC_API_URL || 'https://api.design-system-studio.fr').replace(/\/+$/, '');
export const DOWNLOADS = (import.meta.env.PUBLIC_DOWNLOAD_URL || 'https://pub-6b486982e0584424a2fdaa8f2d9f0a1a.r2.dev/stable').replace(
  /\/+$/,
  '',
);

// Page Figma Community du plugin, posée au build dès sa publication (en revue).
export const FIGMA_PLUGIN = import.meta.env.PUBLIC_FIGMA_PLUGIN_URL || '';

export interface Catalog {
  currency: 'eur';
  mode: 'live' | 'test' | 'off';
  pro: { amountCents: number; interval: 'month'; includedCents: number };
  packs: { pack: string; amountCents: number }[];
  welcomeCents: number;
  generationCents: { wall: number; assistant: number };
}

let cached: Promise<Catalog> | undefined;
// `SITE_CATALOG_FILE` : catalogue JSON local, réservé aux tests (aucun réseau).
export function loadCatalog(): Promise<Catalog> {
  cached ??= (async () => {
    const file = process.env.SITE_CATALOG_FILE;
    if (file) return JSON.parse(readFileSync(file, 'utf8')) as Catalog;
    const res = await fetch(`${API}/v1/billing/catalog`);
    // Message de build pour Romain, jamais affiché sur le site.
    if (!res.ok) throw new Error(`Catalogue illisible (${res.status}) sur ${API} : prix non publiés, build arrêté.`); // i18n-ignore
    return (await res.json()) as Catalog;
  })();
  return cached;
}

// Fichiers à nom fixe poussés par release.yml à chaque version (lot 7) ;
// `icon` : logo pixel du système (components/PixelIcon.astro), aussi clé de
// ses textes (`site.installer.<icon>.detail` et `.note` de i18n/*/site.json) ;
// `command` : commande à lancer au premier lancement, affichée sous la note.
export const INSTALLERS = [
  { os: 'Windows', icon: 'windows', file: 'DS-Studio-Setup.exe' },
  // App non signée téléchargée : macOS la dit « endommagée », sans bouton
  // pour l'ouvrir quand même ; le clic droit → Ouvrir ne marche plus depuis
  // macOS 15. Retirer la quarantaine (2026-11-16, pas encore essayé sur un
  // vrai Mac : references/pieges.md du projet).
  { os: 'macOS', icon: 'apple', file: 'DS-Studio.dmg', command: 'xattr -cr /Applications/DS-Studio.app' },
  { os: 'Linux', icon: 'linux', file: 'DS-Studio.AppImage' },
] as const;
