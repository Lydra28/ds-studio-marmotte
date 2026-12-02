// Site en deux langues (version anglaise, lot 4) : pages françaises à la
// racine, inchangées, pages anglaises sous /en/. Textes dans
// i18n/<langue>/site.json ; correspondance des adresses dans
// i18n/routes.json, seule source (lue aussi par le serveur en ligne pour ses
// liens, server/i18n.ts, et plus tard par les balises hreflang de Base.astro).
// Lu au build par les pages et dans le navigateur par les scripts du compte.
import routes from '../../../i18n/routes.json' with { type: 'json' };
import fr from '../../../i18n/fr/site.json' with { type: 'json' };
import en from '../../../i18n/en/site.json' with { type: 'json' };
import { LANG_NAMES, LOCALE, isLang, money, translator, type Lang, type Vars } from '../../../app/shared/i18n-core.ts';

export { LANG_NAMES, LOCALE, type Lang };
export type SiteKey = keyof typeof fr;
/** Adresse d'une page française, clé de i18n/routes.json. */
export type FrPath = keyof typeof routes;

const tr = translator<Record<SiteKey, string>>({ fr, en });
export const t = (lang: Lang, key: SiteKey, vars?: Vars) => tr.text(lang, key, vars);

/** Langue d'une page d'après son adresse. */
export const langOfPath = (path: string): Lang => (/^\/en(\/|$)/.test(path) ? 'en' : 'fr');

/** Adresse d'une page dans une langue, depuis son adresse française. */
export const pathFor = (lang: Lang, frPath: FrPath): string => (lang === 'fr' ? frPath : routes[frPath]);

const toFrench = Object.fromEntries(Object.entries(routes).map(([f, e]) => [e, f])) as Record<string, FrPath>;
/** Même page dans l'autre langue, ou `null` (page sans équivalent : 404). */
export function alternate(path: string): string | null {
  const p = path.endsWith('/') ? path : `${path}/`;
  if (langOfPath(p) === 'en') return toFrench[p] ?? null;
  return p in routes ? routes[p as FrPath] : null;
}

// Ancres de la page Compte, propres à chaque langue (adresse lisible).
export const ANCHORS = {
  signup: { fr: 'creer', en: 'create' },
  withdrawal: { fr: 'retractation', en: 'withdrawal' },
} as const satisfies Record<string, Record<Lang, string>>;

/** Montant du catalogue (centimes d'euro) : « 9,99 € », « €9.99 ». */
export const eur = (lang: Lang, cents: number) => money(cents, 'EUR', lang);

/** Langue de la page dans le navigateur (`<html lang>`), français par défaut. */
export const docLang = (): Lang => {
  const lang = document.documentElement.lang;
  return isLang(lang) ? lang : 'fr';
};
