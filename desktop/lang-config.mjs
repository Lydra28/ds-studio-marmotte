// Langue de l'interface au lancement (version anglaise, plan du 2026-11-26),
// décision pure testée (tests/lang.test.ts), appliquée par desktop/main.mjs :
// - `lang` déjà dans settings.json : gardée (choix du sélecteur de Réglages) ;
// - sinon DS_STUDIO_LANG valide l'impose sans l'écrire (tests ; même ordre
//   que app/server/lang.ts et `tr` de main.mjs) ;
// - settings.json absent : premier lancement, langue du système (français si
//   elle commence par « fr », anglais sinon) ;
// - settings.json présent sans `lang` : installation antérieure, français ;
// - settings.json illisible : rien écrit (il garde le dossier des projets),
//   français pour cette fois.
export const LANGS = ['fr', 'en'];

export function decideLang({ existed, readable, stored, forced, system }) {
  if (!readable) return { lang: LANGS.includes(forced) ? forced : 'fr', write: false };
  if (LANGS.includes(stored)) return { lang: stored, write: false };
  if (LANGS.includes(forced)) return { lang: forced, write: false };
  const lang = existed ? 'fr' : String(system ?? '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
  return { lang, write: true };
}
