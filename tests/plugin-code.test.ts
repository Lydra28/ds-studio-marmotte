import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { askSchema } from '../app/server/assistant.js';
import { frenchIn } from './french-words.js';

// Code du plugin (figma-plugin/code.js) exécuté contre un faux Figma réduit à
// ce qu'utilisent le transfert et la remise à zéro (sans composant).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'abcdefghijklmnopqrstuv';
const PAGE = 'DS-Studio · Foundations';

function fakeFigma() {
  let n = 0;
  const data = () => {
    const d = new Map<string, string>();
    return { getPluginData: (k: string) => d.get(k) ?? '', setPluginData: (k: string, v: string) => void d.set(k, v) };
  };
  const collections: any[] = [];
  const variables: any[] = [];
  const pages: any[] = [];
  const page = (name: string) => {
    const p = {
      type: 'PAGE',
      name,
      children: [] as unknown[],
      loadAsync: async () => {},
      findAllWithCriteria: () => [],
      remove: () => void pages.splice(pages.indexOf(p), 1),
      ...data(),
    };
    pages.push(p);
    return p;
  };
  const collection = (name: string) => {
    const c = {
      id: `c${++n}`,
      name,
      modes: [{ modeId: `m${++n}`, name: 'Mode 1' }],
      variableIds: [] as string[],
      hiddenFromPublishing: false,
      renameMode(id: string, to: string) {
        c.modes.find((m) => m.modeId === id)!.name = to;
      },
      addMode(to: string) {
        const modeId = `m${++n}`;
        c.modes.push({ modeId, name: to });
        return modeId;
      },
      remove() {
        collections.splice(collections.indexOf(c), 1);
        for (const id of c.variableIds) variables.splice(variables.findIndex((v) => v.id === id), 1);
      },
      ...data(),
    };
    collections.push(c);
    return c;
  };
  const posted: any[] = [];
  const figma: any = {
    fileKey: KEY,
    root: { name: 'Fichier test', children: pages, ...data() },
    currentPage: null,
    showUI: () => {},
    ui: { postMessage: (m: unknown) => posted.push(m), onmessage: null },
    setCurrentPageAsync: async (p: unknown) => void (figma.currentPage = p),
    createPage: () => page('Page'),
    variables: {
      getLocalVariableCollectionsAsync: async () => [...collections],
      getLocalVariablesAsync: async () => [...variables],
      createVariableCollection: collection,
      createVariable: (name: string, col: any, type: string) => {
        const v = { id: `v${++n}`, name, variableCollectionId: col.id, resolvedType: type, values: {} as Record<string, unknown>, setValueForMode: (m: string, x: unknown) => void (v.values[m] = x) };
        col.variableIds.push(v.id);
        variables.push(v);
        return v;
      },
      createVariableAlias: (v: any) => ({ type: 'VARIABLE_ALIAS', id: v.id }),
      getVariableByIdAsync: async (id: string) => variables.find((v) => v.id === id) ?? null,
    },
    mixed: Symbol('mixed'),
  };
  figma.currentPage = page('Mes écrans');
  return { figma, collections, pages, posted, collection, page };
}

async function load() {
  const fake = fakeFigma();
  vm.runInNewContext(await readFile(path.join(root, 'figma-plugin/code.js'), 'utf8'), { figma: fake.figma, __html__: '' });
  const send = async (msg: unknown) => {
    await fake.figma.ui.onmessage(msg);
    return JSON.parse(JSON.stringify(fake.posted.at(-1))); // copie comme postMessage, hors du contexte vm
  };
  return { ...fake, send };
}

const target = { fileKey: KEY, page: PAGE, protectedPages: [] };
const color = (r: number) => ({ r, g: 0, b: 0 });
const payload = {
  project: 'Test',
  target,
  font: null,
  components: [],
  collections: [
    { name: 'Primitives', modes: ['default'], variables: [{ name: 'color/a', type: 'COLOR', scopes: [], hidden: true, description: '', values: { default: color(1) } }] },
    { name: 'Tokens', modes: ['light'], variables: [{ name: 'bg/a', type: 'COLOR', scopes: [], hidden: false, description: '', values: { light: { alias: 'color/a', collection: 'Primitives' } } }] },
    { name: 'Typography', modes: ['desktop', 'mobile'], variables: [] },
  ],
};

test('plugin : transfert refusé sur une collection du même nom que DS-Studio n’a pas créée', async () => {
  const f = await load();
  f.collection('Primitives'); // DS du fichier, écrit à la main
  const names = payload.collections.map((c) => c.name);
  // Annoncé avant le clic : l'interface désactive « Transférer ».
  const check = await f.send({ type: 'check', collections: names, page: PAGE, known: false });
  assert.match(check.foreign, /sa propre collection « Primitives »/);
  assert.equal((await f.send({ type: 'check', collections: names, page: PAGE, known: true })).foreign, null);
  const res = await f.send({ type: 'transfer', payload, known: false });
  assert.equal(res.type, 'error');
  assert.match(res.message, /collection « Primitives »/);
  assert.deepEqual(f.collections.map((c) => c.name), ['Primitives']); // rien d'écrit
  assert.deepEqual(f.pages.map((p) => p.name), ['Mes écrans']);
});

test('plugin : remise à zéro limitée à ce que DS-Studio a écrit', async () => {
  const f = await load();
  f.collection('Color'); // collections et pages de Romain : jamais touchées
  assert.equal((await f.send({ type: 'transfer', payload, known: false })).type, 'transferred');
  assert.deepEqual(f.collections.map((c) => c.name), ['Color', 'Primitives', 'Tokens', 'Typography']);
  await f.figma.setCurrentPageAsync(f.pages.find((p) => p.name === PAGE));

  // Mauvais fichier : refus avant tout inventaire.
  assert.equal((await f.send({ type: 'reset-plan', target: { ...target, fileKey: 'zyxwvutsrqponmlkjihgfe' }, known: false })).type, 'error');
  const { plan } = await f.send({ type: 'reset-plan', target, known: false });
  assert.deepEqual(plan.collections, [
    { name: 'Primitives', variables: 1 },
    { name: 'Tokens', variables: 1 },
    { name: 'Typography', variables: 0 },
  ]);
  assert.equal(plan.page.name, PAGE);
  assert.equal(f.collections.length, 4); // l'inventaire ne supprime rien

  const { removed } = await f.send({ type: 'reset', target, known: false });
  assert.deepEqual(removed, { collections: ['Primitives', 'Tokens', 'Typography'], variables: 2, page: PAGE, components: [] });
  assert.deepEqual(f.collections.map((c) => c.name), ['Color']);
  assert.deepEqual(f.pages.map((p) => p.name), ['Mes écrans']);
  assert.equal(f.figma.currentPage.name, 'Mes écrans'); // quittée avant suppression
});

test('plugin : collections écrites avant la marque reconnues seulement avec un reçu de transfert', async () => {
  const f = await load();
  f.collection('Primitives');
  f.page(PAGE);
  const without = (await f.send({ type: 'reset-plan', target, known: false })).plan;
  assert.deepEqual([without.collections, without.page], [[], null]);
  const withReceipt = (await f.send({ type: 'reset-plan', target, known: true })).plan;
  assert.deepEqual(withReceipt.collections, [{ name: 'Primitives', variables: 0 }]);
  assert.equal(withReceipt.page.name, PAGE);
  // Avec le reçu, le transfert reprend la collection existante et la marque.
  assert.equal((await f.send({ type: 'transfer', payload, known: true })).type, 'transferred');
  assert.equal(f.collections.filter((c) => c.name === 'Primitives').length, 1);
  assert.equal(f.collections[0].getPluginData('dsStudio'), '1');
});

test('plugin : sélection résumée en lecture seule, au format attendu par l’assistant', async () => {
  const f = await load();
  f.figma.currentPage.selection = [];
  assert.match((await f.send({ type: 'read-selection' })).message, /Sélectionner au moins un calque/);
  const col = f.collection('Tokens');
  const space = f.figma.variables.createVariable('space/md', col, 'FLOAT');
  const text = {
    name: 'Titre',
    type: 'TEXT',
    width: 120,
    height: 18.004,
    characters: 'Bonjour',
    fontSize: 11,
    fontName: { family: 'Inter', style: 'Bold' },
    fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
    boundVariables: {},
  };
  const card = {
    name: 'Carte',
    type: 'FRAME',
    width: 320,
    height: 200,
    layoutMode: 'VERTICAL',
    itemSpacing: 14,
    paddingTop: 16,
    paddingRight: 16,
    paddingBottom: 16,
    paddingLeft: 16,
    cornerRadius: f.figma.mixed, // coins différents : ignoré
    boundVariables: { paddingTop: { type: 'VARIABLE_ALIAS', id: space.id } },
    fills: [{ type: 'SOLID', visible: false, color: { r: 0, g: 0, b: 0 } }],
    children: [text],
  };
  f.figma.currentPage.selection = [card];
  const { selection } = await f.send({ type: 'read-selection' });
  const parsed = askSchema.parse({ message: 'x', selection }).selection!;
  assert.equal(parsed.file, 'Fichier test');
  assert.deepEqual(parsed.nodes[0].gap, { v: 14, var: null });
  assert.deepEqual(parsed.nodes[0].padding?.[0], { v: 16, var: 'space/md' });
  assert.equal(parsed.nodes[0].radius, undefined);
  assert.equal(parsed.nodes[0].fills, undefined); // remplissage masqué
  assert.deepEqual(parsed.nodes[1], {
    name: 'Titre',
    type: 'TEXT',
    depth: 1,
    size: [120, 18],
    fills: [{ hex: '#ff0000', var: null }],
    text: { content: 'Bonjour', size: { v: 11, var: null }, family: 'Inter', style: 'Bold' },
  });
  assert.equal(card.itemSpacing, 14); // rien de modifié
});

test('interface du plugin : script valide, réponses de l’assistant rendues sans HTML du modèle', async () => {
  const html = await readFile(path.join(root, 'figma-plugin/ui.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new vm.Script(script));
  const pick = (name: string) => new RegExp(`const ${name} = (.*);`).exec(script)![1];
  const body = /function rich\(text\) \{([\s\S]*?)\r?\n {2}\}\r?\n/.exec(script)![1];
  const rich = new Function('esc', 'inline', 'text', body);
  const out = rich(vm.runInNewContext(pick('esc')), vm.runInNewContext(pick('inline')), '**Nom** `Button` <img>\n\n- a\n- b');
  assert.equal(out, '<p><strong>Nom</strong> <code>Button</code> &lt;img&gt;</p><ul><li>a</li><li>b</li></ul>');
});

test('plugin : fichier identifié par son lien collé, sans figma.fileKey (plugin Community)', async () => {
  const f = await load();
  f.figma.fileKey = undefined; // plugin de la Community : pas d'API privée
  f.figma.clientStorage = { getAsync: async () => ({}), setAsync: async () => {} };
  const init = await f.send({ type: 'init' });
  assert.equal(init.file.key, null);
  const bad = await f.send({ type: 'link-file', fileKey: 'https://example.com/design/' + KEY + '/x' });
  assert.equal(bad.type, 'error');
  assert.match(bad.message, /Lien Figma attendu/);
  assert.equal(f.figma.root.getPluginData('dsStudioFileKey'), '');
  const linked = await f.send({ type: 'link-file', fileKey: 'https://www.figma.com/design/' + KEY + '/Mon-DS?node-id=1-2&t=abc' });
  assert.equal(linked.type, 'file');
  assert.deepEqual(linked.file, { key: KEY, native: false, name: 'Fichier test' });
  // Le transfert accepte alors ce fichier comme cible, comme avec une clé native.
  assert.equal((await f.send({ type: 'transfer', payload, known: false })).type, 'transferred');
  // Clé seule acceptée aussi ; une clé native existante rend la liaison inutile.
  f.figma.fileKey = KEY;
  assert.match((await f.send({ type: 'link-file', fileKey: KEY })).message, /liaison inutile/);
});

// Revue du 2026-11-13, n° 12 : le lien de la cible collé dans un autre fichier
// ne suffit plus à faire écrire dans ses collections ni à les supprimer.
test('plugin : fichier lié à la main, le reçu de transfert ne vaut que si DS-Studio y a déjà écrit', async () => {
  const f = await load();
  f.figma.fileKey = undefined; // plugin Community
  const names = payload.collections.map((c) => c.name);
  const foreign = f.collection('Tokens'); // DS du fichier, écrit à la main
  f.page(PAGE);
  await f.send({ type: 'link-file', fileKey: 'https://www.figma.com/design/' + KEY + '/Autre-fichier' });

  // Reçu de l'atelier pour cette clé, mais rien de DS-Studio dans ce document : refus maintenus.
  assert.match((await f.send({ type: 'check', collections: names, page: PAGE, known: true })).foreign, /sa propre collection « Tokens »/);
  const refused = await f.send({ type: 'transfer', payload, known: true });
  assert.equal(refused.type, 'error');
  assert.match(refused.message, /Transfert refusé/);
  assert.equal(foreign.getPluginData('dsStudio'), '', 'collection du fichier jamais marquée');
  const plan = (await f.send({ type: 'reset-plan', target, known: true })).plan;
  assert.deepEqual([plan.collections, plan.page], [[], null], 'rien à supprimer : rien n’est à DS-Studio');

  // DS-Studio a déjà écrit dans ce document (marque) : le reçu compte de nouveau.
  f.collection('Primitives').setPluginData('dsStudio', '1');
  assert.equal((await f.send({ type: 'check', collections: names, page: PAGE, known: true })).foreign, null);
  assert.equal((await f.send({ type: 'transfer', payload, known: true })).type, 'transferred');
});

// Version anglaise (lot 6) : interface et messages de code.js dans la langue
// de l'atelier une fois relié (en-tête X-DS-Lang), sinon celle de Figma.
// ui.html exécuté contre un faux DOM réduit à ce qu'il touche au chargement.
type Reply = { status: number; lang?: string; body: unknown };
async function loadUi(language: string, respond: Reply | ((url: string) => Reply)) {
  const html = await readFile(path.join(root, 'figma-plugin/ui.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  const els = new Map<string, any>();
  const el = (attrs: Record<string, string> = {}) => ({ textContent: '', innerHTML: '', placeholder: '', value: '', hidden: false, disabled: false, checked: false, dataset: attrs, scrollIntoView() {}, requestSubmit() {} });
  els.set('main', { ...el(), hidden: true });
  const tagged = [...html.matchAll(/data-i18n(-placeholder)?="([^"]+)"/g)].map((m) =>
    el(m[1] ? { i18nPlaceholder: m[2] } : { i18n: m[2] }),
  );
  const posted: any[] = [];
  const ctx: any = {
    navigator: { language },
    parent: { postMessage: (m: any) => posted.push(JSON.parse(JSON.stringify(m.pluginMessage))) }, // copie hors du contexte vm
    document: {
      documentElement: { lang: '' },
      getElementById: (id: string) => els.get(id) ?? (els.set(id, el()), els.get(id)),
      querySelectorAll: (sel: string) =>
        sel === '[data-i18n]' ? tagged.filter((e) => e.dataset.i18n) : sel === '[data-i18n-placeholder]' ? tagged.filter((e) => e.dataset.i18nPlaceholder) : [],
    },
    fetch: async (url: string) => {
      const r = typeof respond === 'function' ? respond(url) : respond;
      return {
        ok: r.status < 400,
        status: r.status,
        headers: { get: (h: string) => (h.toLowerCase() === 'x-ds-lang' ? r.lang ?? null : null) },
        json: async () => r.body,
      };
    },
  };
  vm.runInNewContext(script, ctx);
  const text = (key: string) => tagged.find((e) => e.dataset.i18n === key)!.textContent;
  const connect = () => ctx.document.getElementById('connect').onsubmit({ preventDefault() {} });
  const message = (pluginMessage: unknown) => ctx.onmessage({ data: { pluginMessage } });
  return { ctx, posted, text, connect, message, $: (id: string) => ctx.document.getElementById(id), error: () => ctx.document.getElementById('error').textContent };
}

test('interface du plugin : langue de Figma avant connexion, puis celle de l’atelier', async () => {
  const fr = await loadUi('fr-FR', { status: 401, body: { error: 'x' } });
  assert.equal(fr.text('ui.connect'), 'Connecter');
  assert.equal(fr.ctx.document.documentElement.lang, 'fr');
  assert.deepEqual(fr.posted[0], { type: 'lang', lang: 'fr' }); // code.js prévenu avant init
  assert.deepEqual(fr.posted[1], { type: 'init' });
  const en = await loadUi('en-US', { status: 401, body: { error: 'x' } });
  assert.equal(en.text('ui.connect'), 'Connect');
  assert.equal(en.text('ask.send'), 'Ask');
  assert.equal(await loadUi('de', { status: 401, body: {} }).then((u) => u.text('ui.connect')), 'Connect');
  // Figma en français, atelier en anglais : tout passe en anglais, code.js aussi.
  const toEn = await loadUi('fr-FR', { status: 401, lang: 'en', body: { error: 'Invalid pairing code.' } });
  await toEn.connect();
  assert.equal(toEn.text('ui.connect'), 'Connect');
  assert.equal(toEn.error(), 'Refused by the app: Invalid pairing code.');
  assert.deepEqual(toEn.posted.at(-1), { type: 'lang', lang: 'en' });
  // Figma en anglais, atelier en français : retour au français.
  const toFr = await loadUi('en-GB', { status: 401, lang: 'fr', body: { error: 'Code refusé.' } });
  await toFr.connect();
  assert.equal(toFr.text('ui.connect'), 'Connecter');
  assert.equal(toFr.error(), 'Refusé par l’atelier : Code refusé.');
  // Atelier d'avant la version anglaise (sans en-tête) : la langue de Figma reste.
  const old = await loadUi('en-US', { status: 401, body: { error: 'Code invalide.' } });
  await old.connect();
  assert.equal(old.text('ui.connect'), 'Connect');
});

test('plugin : messages de code.js dans la langue de l’interface, noms écrits dans Figma inchangés', async () => {
  const f = await load();
  f.figma.fileKey = KEY;
  assert.match((await f.send({ type: 'link-file', fileKey: 'x' })).message, /^Figma fournit déjà la clé/);
  await f.figma.ui.onmessage({ type: 'lang', lang: 'en' });
  assert.equal((await f.send({ type: 'link-file', fileKey: 'x' })).message, 'Figma already provides this file’s key: no link needed.');
  await f.figma.ui.onmessage({ type: 'lang', lang: 'de' }); // langue inconnue ignorée
  assert.match((await f.send({ type: 'link-file', fileKey: 'x' })).message, /^Figma already/);
  // Transfert en anglais : collections et page sous leurs noms d'origine (relus par l'atelier).
  await f.send({ type: 'transfer', payload, known: null });
  assert.deepEqual(f.collections.map((c: any) => c.name).sort(), ['Primitives', 'Tokens', 'Typography']);
  assert.ok(f.pages.some((p: any) => p.name === PAGE));
});

// Projet relié, version acceptée et déjà transférée, remise à zéro préparée :
// tout ce que dessine loadProject (pluriels, date, plan) en anglais, puis
// bascule de langue en cours de session (atelier relancé dans l'autre langue).
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&\w+;/g, ' ');
test('interface du plugin : projet relié dessiné sans français, puis bascule de langue en cours de session', async () => {
  let lang = 'en';
  const project = { slug: 'demo', name: 'Demo', version: 3, assistant: true, known: true, figma: { fileKey: KEY, page: PAGE } };
  const payload = {
    revision: 3, hash: 'abcdef0123456789', acceptedAt: '2026-12-01T10:00:00Z', findings: 2,
    collections: [{ name: 'Primitives', modes: ['default'], variables: [1] }, { name: 'Tokens', modes: ['light', 'dark'], variables: [1, 2, 3] }],
    components: [{ name: 'Button', status: 'figma' }],
    target: { fileKey: KEY, page: PAGE },
    transferred: { hash: 'abcdef0123456789', date: '2026-12-01T11:00:00Z' },
  };
  const ui = await loadUi('fr-FR', (url) => ({ status: 200, lang, body: url.includes('/payload') ? payload : [project] }));
  await ui.message({ type: 'init', file: { key: KEY, name: 'Demo file', native: true }, settings: {} });
  await ui.connect();
  await settle();
  const details = () => strip(ui.$('details').innerHTML);
  assert.match(details(), /Send v3 again/);
  assert.match(details(), /2 issues/);
  assert.match(details(), /Tokens: 3 variables · light \/ dark/);
  assert.match(details(), /Primitives: 1 variable · default/);
  assert.match(details(), /Already sent on 01\/12\/2026/);
  assert.equal(ui.$('status').textContent, 'Connected · 1 project');
  await ui.message({ type: 'reset-plan', plan: { collections: [{ name: 'Tokens', variables: 3 }], page: { name: PAGE, layers: 1 }, onlyPage: false, components: ['Button'], elsewhere: 2 } });
  const plan = strip(ui.$('reset-zone').innerHTML);
  assert.match(plan, /“Tokens” collection: 3 variables/);
  assert.match(plan, /1 layer, including Button/);
  assert.match(plan, /2 instances placed on other pages will remain/);
  for (const [name, text] of [['details', details()], ['reset-zone', plan]])
    assert.ok(!frenchIn(text.replaceAll(PAGE, '')), `${name} : français restant : ${text}`);
  // L'atelier repart en français : au prochain appel, tout repasse en français, message périmé retiré.
  lang = 'fr';
  ui.posted.length = 0;
  await ui.message({ type: 'file', file: { key: KEY, name: 'Demo file', native: true } });
  await settle();
  assert.match(details(), /Transférer v3 à nouveau/);
  assert.match(details(), /2 écarts/);
  assert.match(details(), /Fichier ouvert/); // texte écrit avant l’appel : redessiné par le dernier appel seul
  assert.equal(ui.text('ui.connect'), 'Connecter');
  assert.equal(ui.$('status').textContent, '');
  assert.deepEqual(ui.posted.filter((m) => m.type === 'lang'), [{ type: 'lang', lang: 'fr' }]);
  // Une seule bascule, pas de boucle d'appels : un nouveau tour reste stable.
  const before = ui.$('details').innerHTML;
  await ui.message({ type: 'file', file: { key: KEY, name: 'Demo file', native: true } });
  await settle();
  assert.equal(ui.$('details').innerHTML, before);
});
