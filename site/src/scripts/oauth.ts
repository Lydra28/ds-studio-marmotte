// Retours de la connexion avec Google ou GitHub (server/oauth.ts) : l'API
// revient sur le site avec `?oauth=<code>` en cas d'échec, et la page de
// connexion de l'app passe son code aux boutons (`?app=`). Textes dans la
// langue de la page (site.oauth.<code> de i18n/*/site.json).
import { t, type Lang, type SiteKey } from '../lib/i18n.ts';

const CODES = ['refus', 'etat', 'adresse', 'indisponible', 'trop', 'erreur'] as const;

/** Message de l'échec signalé dans l'adresse (retiré de l'adresse), ou `null`. */
export function takeOAuthError(lang: Lang): string | null {
  const params = new URLSearchParams(location.search);
  const code = params.get('oauth');
  if (code === null) return null;
  params.delete('oauth');
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  const known = (CODES as readonly string[]).includes(code) ? code : 'erreur';
  return t(lang, `site.oauth.${known}` as SiteKey);
}

/** Code de connexion de l'app lu dans l'adresse (`XXXX-XXXX`), ou `null`. */
export function appCode(param: string): string | null {
  const raw = (new URLSearchParams(location.search).get(param) ?? '').trim().toUpperCase().replace('-', '');
  return /^[BCDFGHJKLMNPQRSTVWXZ]{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : null;
}

/** Les boutons Google et GitHub ramènent sur la page de connexion de l'app. */
export function carryAppCode(root: ParentNode, code: string) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[data-oauth]')) {
    const url = new URL(a.href);
    url.searchParams.set('app', code);
    a.href = url.toString();
  }
}
