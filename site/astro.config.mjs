import { existsSync, renameSync, rmdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// Page introuvable anglaise : Astro écrit pages/en/404.astro en
// en/404/index.html, Cloudflare (« 404-page » de wrangler.jsonc) sert le
// 404.html le plus proche de l'adresse demandée → déplacée en en/404.html.
const englishNotFound = {
  name: 'ds-en-404',
  hooks: {
    'astro:build:done': ({ dir }) => {
      // Déjà en en/404.html (autre version d'Astro) : rien à faire.
      if (!existsSync(new URL('en/404/index.html', dir))) return;
      renameSync(new URL('en/404/index.html', dir), new URL('en/404.html', dir));
      rmdirSync(new URL('en/404/', dir));
    },
  },
};

// Site statique (Cloudflare Pages). Aucun script ni style en ligne : la CSP
// de dist/_headers (scripts/headers.mjs) n'autorise que des fichiers du site.
export default defineConfig({
  site: 'https://design-system-studio.fr',
  output: 'static',
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never', format: 'directory' },
  devToolbar: { enabled: false },
  integrations: [englishNotFound],
  vite: {
    // Commentaires légaux (/*! … */) gardés dans le JS publié : notice MIT
    // du moteur des requins (site/src/scripts/ocean.ts), exigée par la licence.
    build: { assetsInlineLimit: 0, rolldownOptions: { output: { comments: { legal: true } } } },
    // Tokens de la DA (app/client/da.css) et logo (desktop/icon.png) lus à
    // leur place dans le dépôt : une seule source pour l'app et le site.
    server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  },
});
