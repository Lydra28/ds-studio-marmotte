import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openLang } from '../app/server/lang.js';
import { getLang, setLang } from '../app/shared/i18n.js';
import { decideLang } from '../desktop/lang-config.mjs';

test('langue : réglages absents → DS_STUDIO_LANG, sinon français ; installation antérieure → français', async (t) => {
  t.after(() => setLang('fr'));
  const empty = await mkdtemp(path.join(os.tmpdir(), 'ds-lang-'));
  assert.equal((await openLang(empty, undefined)).get(), 'fr');
  assert.equal((await openLang(empty, 'en')).get(), 'en');
  assert.equal(getLang(), 'en');
  assert.equal((await openLang(empty, 'de')).get(), 'fr');
  // settings.json d'avant la version anglaise : pas de `lang`, donc français.
  const old = await mkdtemp(path.join(os.tmpdir(), 'ds-lang-'));
  await writeFile(path.join(old, 'settings.json'), JSON.stringify({ projects: 'C:/projets' }));
  assert.equal((await openLang(old, undefined)).get(), 'fr');
});

test('langue : le choix est gardé sans perdre les autres réglages, et prime sur DS_STUDIO_LANG', async (t) => {
  t.after(() => setLang('fr'));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ds-lang-'));
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ projects: 'C:/projets' }));
  const store = await openLang(dir, undefined);
  await store.set('en');
  assert.equal(store.get(), 'en');
  assert.equal(getLang(), 'en');
  assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'settings.json'), 'utf8')), { projects: 'C:/projets', lang: 'en' });
  assert.equal((await openLang(dir, 'fr')).get(), 'en');
});

test('langue au lancement de l’app : premier lancement selon le système, installation antérieure en français', () => {
  const base = { existed: false, readable: true, stored: undefined, forced: undefined, system: 'en-US' };
  assert.deepEqual(decideLang(base), { lang: 'en', write: true });
  assert.deepEqual(decideLang({ ...base, system: 'fr-CA' }), { lang: 'fr', write: true });
  assert.deepEqual(decideLang({ ...base, system: null }), { lang: 'en', write: true });
  // settings.json d'une version d'avant : français, même sur un système anglais.
  assert.deepEqual(decideLang({ ...base, existed: true }), { lang: 'fr', write: true });
  // Choix du sélecteur gardé.
  assert.deepEqual(decideLang({ ...base, existed: true, stored: 'en', system: 'fr-FR' }), { lang: 'en', write: false });
  // Fichier illisible : jamais réécrit (il porte le dossier des projets).
  assert.deepEqual(decideLang({ ...base, existed: true, readable: false }), { lang: 'fr', write: false });
  // DS_STUDIO_LANG (tests) : seulement sans choix enregistré, jamais écrit.
  assert.deepEqual(decideLang({ ...base, existed: true, stored: 'en', forced: 'fr' }), { lang: 'en', write: false });
  assert.deepEqual(decideLang({ ...base, forced: 'fr' }), { lang: 'fr', write: false });
  assert.deepEqual(decideLang({ ...base, stored: 'fr', forced: 'fr' }), { lang: 'fr', write: false });
});

test('langue : settings.json illisible jamais réécrit par le sélecteur', async (t) => {
  t.after(() => setLang('fr'));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ds-lang-'));
  await writeFile(path.join(dir, 'settings.json'), '{"projects": "C:/proj');
  const store = await openLang(dir, undefined);
  assert.equal(store.get(), 'fr');
  await assert.rejects(store.set('en'));
  assert.equal(await readFile(path.join(dir, 'settings.json'), 'utf8'), '{"projects": "C:/proj');
  assert.equal(store.get(), 'fr');
});
