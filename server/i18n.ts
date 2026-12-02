// Langue du serveur en ligne (version anglaise, lot 3) : une langue par
// requête (en-tête `X-DS-Lang` envoyé par l'app et le site, français sans
// lui : clients d'avant), une par compte pour les mails (colonne `lang`,
// migration 0009). Dictionnaires `i18n/<langue>/server.json` (erreurs,
// réponses, pages, Stripe) et `mail.json` ; adresses du site en anglais par
// `i18n/routes.json`, seule source (lue aussi par le site).
import type { Context } from 'hono';
import { isLang, LOCALE, translator, type Lang, type Vars } from '../app/shared/i18n-core.js';
import frServer from '../i18n/fr/server.json' with { type: 'json' };
import enServer from '../i18n/en/server.json' with { type: 'json' };
import frMail from '../i18n/fr/mail.json' with { type: 'json' };
import enMail from '../i18n/en/mail.json' with { type: 'json' };
import routes from '../i18n/routes.json' with { type: 'json' };

export { isLang, type Lang, type Vars };
export { longDate, money, moneyExact } from '../app/shared/i18n-core.js';
type ServerDict = typeof frServer & typeof frMail;
const dicts = translator<ServerDict>({ fr: { ...frServer, ...frMail }, en: { ...enServer, ...enMail } });
export type ServerKey = keyof ServerDict & string;
const KEYS = new Set(Object.keys(frServer).concat(Object.keys(frMail)));
export const isServerKey = (value: unknown): value is ServerKey => typeof value === 'string' && KEYS.has(value);
/** Message d'une erreur Zod : clé posée dans le schéma, sinon « Requête invalide. ». */
export const issueKey = (message: string | undefined): ServerKey => (isServerKey(message) ? message : 'server.core.invalidBody');
export const tr = dicts.text;
export const trn = dicts.plural;

export const LANG_HEADER = 'x-ds-lang';
/** Langue demandée par la requête ; absente ou inconnue : français (comme avant). */
export function requestLang(c: Context): Lang {
  const lang = c.req.header(LANG_HEADER);
  return isLang(lang) ? lang : 'fr';
}
/** Langue explicitement demandée, sinon `null` (ne change pas celle du compte). */
export function askedLang(c: Context): Lang | null {
  const lang = c.req.header(LANG_HEADER);
  return isLang(lang) ? lang : null;
}

export type SitePath = keyof typeof routes;
/** Chemin d'une page du site dans une langue (`/compte/` → `/en/account/`). */
export const sitePath = (lang: Lang, path: SitePath) => (lang === 'fr' ? path : routes[path]);

/**
 * Langue d'une page HTML de l'API (lien de mail, retour Stripe ou OAuth sans
 * site) : en-tête, sinon `?lang=` s'il est valide, sinon français.
 */
export function pageLang(c: Context): Lang {
  const lang = askedLang(c) ?? c.req.query('lang');
  return isLang(lang) ? lang : 'fr';
}
/** `&lang=en` à ajouter à une adresse de l'API qui a déjà un paramètre ; rien en français. */
export const langQuery = (lang: Lang) => (lang === 'fr' ? '' : `&lang=${lang}`);

/** Date et heure d'un mail, heure de Paris : « 25 novembre 2026 à 14:03 » ; « 25 Nov 2026, 14:03 ». */
export const dateTime = (at: Date, lang: Lang) =>
  at.toLocaleString(LOCALE[lang], { dateStyle: lang === 'fr' ? 'long' : 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' });
