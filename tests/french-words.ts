// Repère du français restant (version anglaise), seule source : tests
// unitaires (tests/i18n.test.ts) et contrôle à l'écran (tests/e2e/french.ts).
export const ACCENT = /[àâçéèêëîïôûùüœÀÂÇÉÈÊËÎÏÔÛÙÜŒ]/;
// Mots outils français qui n'existent pas en anglais.
export const FRENCH_WORDS = /\b(le|la|les|des|du|une|est|sont|pour|avec|dans|sur|pas|vous|votre|vos|aux|cette|qui|que|mais|ou)\b/i;
export const frenchIn = (text: string) => ACCENT.test(text) || FRENCH_WORDS.test(text.replace(/\{\w+\}/g, ''));
