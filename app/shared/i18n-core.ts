// Cœur de la traduction, sans dictionnaire : langues, variables, pluriels.
// Partagé par l'app (app/shared/i18n.ts) et le serveur en ligne
// (server/i18n.ts, une langue par requête) ; aucun état global ici.
export const LANGS = ['fr', 'en'] as const;
export type Lang = (typeof LANGS)[number];
// Noms des langues dans leur propre langue (sélecteur), jamais traduits.
export const LANG_NAMES: Record<Lang, string> = { fr: 'Français', en: 'English' };

export const isLang = (value: unknown): value is Lang => typeof value === 'string' && (LANGS as readonly string[]).includes(value);
// « fr-FR », « fr » → français ; toute autre langue (ou aucune) → anglais.
export const langOf = (tag: string | null | undefined): Lang => (tag?.toLowerCase().startsWith('fr') ? 'fr' : 'en');

export type Vars = Record<string, string | number>;
// Variables `{nom}` ; une variable absente reste visible (`{nom}`), jamais vide.
export function fill(template: string, vars?: Vars) {
  return vars ? template.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all)) : template;
}

// Traducteur d'une surface (app, serveur en ligne…) : même mécanique, ses
// propres dictionnaires. Pluriel par Intl.PluralRules : clés `<base>.one` et
// `<base>.other`, `{n}` posé par `tn`.
export function translator<D extends Record<string, string>>(dicts: Record<Lang, D>) {
  type Key = keyof D & string;
  type PluralBase = { [K in Key]: K extends `${infer B}.other` ? B : never }[Key];
  const text = (lang: Lang, key: Key, vars?: Vars) => fill(dicts[lang][key] ?? dicts.fr[key] ?? key, vars);
  const plural = (lang: Lang, base: PluralBase, n: number, vars?: Vars) => {
    const form = new Intl.PluralRules(lang).select(n) === 'one' ? 'one' : 'other';
    return text(lang, `${base}.${form}` as Key, { n, ...vars });
  };
  return { text, plural };
}

// Formats d'un texte dans une langue donnée (l'app passe la sienne par
// app/shared/i18n.ts, le serveur en ligne celle de la requête ou du compte).
export const LOCALE: Record<Lang, string> = { fr: 'fr-FR', en: 'en-GB' };
// Montants écrits à la main plutôt que par `style: 'currency'` : le français
// garde exactement l'affichage d'avant (« 9,99 € », espace simple), l'anglais
// met le symbole devant (« €9.99 »).
const SYMBOL = { EUR: '€', USD: '$' } as const;
export type Currency = keyof typeof SYMBOL;
export function amountOf(cents: number, lang: Lang, digits: number) {
  return (cents / 100).toLocaleString(LOCALE[lang], { minimumFractionDigits: digits, maximumFractionDigits: 2 });
}
export const priced = (num: string, currency: Currency, lang: Lang) => (lang === 'fr' ? `${num} ${SYMBOL[currency]}` : `${SYMBOL[currency]}${num}`);
// Deux décimales toujours (« 9,99 € », « 5,00 € »).
export const moneyExact = (cents: number, currency: Currency, lang: Lang) => priced(amountOf(cents, lang, 2), currency, lang);
// Montant rond sans décimales (« 5 € », « €5 »), sinon deux.
export const money = (cents: number, currency: Currency, lang: Lang) =>
  cents % 100 === 0 ? priced(String(cents / 100), currency, lang) : moneyExact(cents, currency, lang);
// « 25 novembre 2026 » ; « 25 Nov 2026 » (glossaire anglais §1). Fuseau du
// système sans `timeZone` (l'app) ; le serveur donne le sien (UTC, Paris).
export const longDate = (iso: string | Date, lang: Lang, timeZone?: string) =>
  new Date(iso).toLocaleDateString(LOCALE[lang], {
    day: 'numeric',
    month: lang === 'fr' ? 'long' : 'short',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  });
