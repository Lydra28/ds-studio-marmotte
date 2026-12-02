// Consignes au modèle (lot 2 de la version anglaise) : même forme dans les deux
// langues, aucun français dans l'anglais, langue suivie à l'appel.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setLang } from '../app/shared/i18n.js';
import { prompts, promptsFor } from '../app/server/prompts.js';
import { selectionFindings } from '../app/server/assistant.js';
import { frenchIn } from './french-words.js';

// Toutes les chaînes d'un jeu de consignes, fonctions appelées avec des valeurs neutres.
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (typeof node === 'function') return texts((node as (...a: unknown[]) => unknown)('Sample', 'gap', 14, 16));
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === 'object') return Object.values(node).flatMap(texts);
  return [];
}

test('consignes : mêmes entrées en français et en anglais, aucun français dans l’anglais', () => {
  const keys = (o: object): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? keys(v).map((x) => `${k}.${x}`) : [k]));
  assert.deepEqual(keys(promptsFor('en')).sort(), keys(promptsFor('fr')).sort());
  const french = texts(promptsFor('en')).flatMap((s) => s.split('\n')).filter(frenchIn);
  assert.deepEqual(french, []);
});

test('consignes : langue lue à l’appel (Lenny, écarts de la sélection du plugin)', (t) => {
  t.after(() => setLang('fr'));
  const nodes = [{ name: 'Card', type: 'FRAME', gap: { v: 14, var: null } }] as never;
  setLang('fr');
  assert.match(prompts().lenny.role, /en français/);
  assert.deepEqual(selectionFindings(nodes), ['Card : gap de 14 px, hors grille de 4 (16 px).']);
  setLang('en');
  assert.match(prompts().lenny.role, /in English/);
  assert.deepEqual(selectionFindings(nodes), ['Card: gap of 14 px, off the 4 px grid (16 px).']);
});
