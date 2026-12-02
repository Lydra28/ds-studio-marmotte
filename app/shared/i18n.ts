// Traduction de l'app (version anglaise, plan du 2026-11-26) : dictionnaires
// JSON de `i18n/<langue>/`, le français est la source, l'anglais a les mêmes
// clés (une clé absente casse `npm run check` ; clés, variables et restes de
// français contrôlés par tests/i18n.test.ts). Termes : glossaire anglais
// (references/2026-11-25-glossaire-anglais.md du projet). Langue unique par
// processus (app mono-utilisateur) : `setLang` au démarrage du serveur local
// et du client, jamais `t()` au chargement d'un module (la langue n'est pas
// encore posée).
// Une surface « app » en plusieurs fichiers (un par zone de l'interface,
// pour traduire sans se gêner) fusionnés ici ; une clé n'existe qu'une fois.
import frApp from '../../i18n/fr/app.json' with { type: 'json' };
import enApp from '../../i18n/en/app.json' with { type: 'json' };
import frShell from '../../i18n/fr/app-shell.json' with { type: 'json' };
import enShell from '../../i18n/en/app-shell.json' with { type: 'json' };
import frWorkspace from '../../i18n/fr/app-workspace.json' with { type: 'json' };
import enWorkspace from '../../i18n/en/app-workspace.json' with { type: 'json' };
import frReview from '../../i18n/fr/app-review.json' with { type: 'json' };
import enReview from '../../i18n/en/app-review.json' with { type: 'json' };
import frShared from '../../i18n/fr/app-shared.json' with { type: 'json' };
import enShared from '../../i18n/en/app-shared.json' with { type: 'json' };
import frServer from '../../i18n/fr/app-server.json' with { type: 'json' };
import enServer from '../../i18n/en/app-server.json' with { type: 'json' };

export { LANGS, LANG_NAMES, isLang, langOf, fill, translator, type Lang, type Vars } from './i18n-core.js';
import * as core from './i18n-core.js';
import { LOCALE, translator, type Currency, type Lang, type Vars } from './i18n-core.js';

type AppDict = typeof frApp & typeof frShell & typeof frWorkspace & typeof frReview & typeof frShared & typeof frServer;
const FR_APP: AppDict = { ...frApp, ...frShell, ...frWorkspace, ...frReview, ...frShared, ...frServer };
const EN_APP: AppDict = { ...enApp, ...enShell, ...enWorkspace, ...enReview, ...enShared, ...enServer };
const app = translator<AppDict>({ fr: FR_APP, en: EN_APP });
export type AppKey = keyof AppDict;

let current: Lang = 'fr';
export const setLang = (lang: Lang) => {
  current = lang;
};
export const getLang = () => current;
export const t = (key: AppKey, vars?: Vars) => app.text(current, key, vars);
export const tn = (base: Parameters<typeof app.plural>[1], n: number, vars?: Vars) => app.plural(current, base, n, vars);

// Formats : « 9,99 € » / « €9.99 », dates longues dans la langue de
// l'interface ; le calcul vit dans i18n-core.ts (partagé avec le serveur).
export const locale = (lang: Lang = current) => LOCALE[lang];
export const moneyExact = (cents: number, currency: Currency = 'EUR', lang: Lang = current) => core.moneyExact(cents, currency, lang);
export const money = (cents: number, currency: Currency = 'EUR', lang: Lang = current) => core.money(cents, currency, lang);
export const longDate = (iso: string, lang: Lang = current) => core.longDate(iso, lang);
export const shortTime = (iso: string, lang: Lang = current) =>
  new Date(iso).toLocaleTimeString(LOCALE[lang], { hour: '2-digit', minute: '2-digit' });
