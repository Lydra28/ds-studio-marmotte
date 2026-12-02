// Version anglaise : aucun français visible dans une zone de l'écran en
// anglais (accents et mots outils français, même repère que tests/i18n.test.ts).
import { expect, type Locator } from '@playwright/test';

import { frenchIn } from '../french-words.js';

// Noms des langues dans leur langue (sélecteur de Réglages) : voulus.
const AUTONYMS = new Set(['Français']);

export async function expectNoFrench(zone: Locator) {
  const lines = (await zone.innerText()).split('\n').map((l) => l.trim()).filter((l) => l && !AUTONYMS.has(l));
  expect(lines.filter(frenchIn), 'texte français dans l’interface anglaise').toEqual([]);
}
