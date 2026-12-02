// Version anglaise (plan du 2026-11-26) : chaînes non traduites.
// 1. Dictionnaires : mêmes clés et mêmes variables en français et en anglais,
//    aucun reste de français dans l'anglais.
// 2. Code : aucun texte accentué hors des dictionnaires (commentaires exclus),
//    sauf dans les fichiers pas encore traduits (PENDING, qui ne fait que
//    rétrécir : un fichier propre doit en sortir). Le français sans accent est
//    attrapé par le contrôle à l'écran des tests e2e en anglais (lot 1).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fill, langOf, money, moneyExact, translator } from '../app/shared/i18n.js';
import { ACCENT, frenchIn } from './french-words.js';
import { TARGETS, block, current, eolOf, pluginDicts } from '../scripts/plugin-i18n.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dir = (lang: string) => path.join(root, 'i18n', lang);
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;

// Même texte dans les deux langues, voulu : noms propres et mots identiques.
// « Lime », « Orange » : couleurs de la section interactive du site.
// « collection(s) », « variable(s) » : décompte du plugin (« {n} variables »),
// comparé sans ses variables.
const SAME = new Set(['Pro', 'GitHub', 'Figma', 'DS-Studio', 'Lenny', 'Version', 'Stripe', 'OK', 'Lime', 'Orange', 'collection', 'collections', 'variable', 'variables']);
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('dictionnaires : chaque surface existe dans les deux langues, mêmes clés, mêmes variables', () => {
  const surfaces = readdirSync(dir('fr')).filter((f) => f.endsWith('.json'));
  assert.ok(surfaces.length > 0);
  for (const file of surfaces) {
    assert.ok(existsSync(path.join(dir('en'), file)), `i18n/en/${file} manquant`);
    const fr = read(path.join(dir('fr'), file));
    const en = read(path.join(dir('en'), file));
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort(), `${file} : clés différentes`);
    for (const key of Object.keys(fr)) {
      assert.deepEqual(vars(en[key]), vars(fr[key]), `${file} ${key} : variables différentes`);
      if (key.endsWith('.one')) assert.ok(`${key.slice(0, -4)}.other` in fr, `${file} ${key} : pluriel sans .other`);
    }
  }
  assert.deepEqual(readdirSync(dir('en')).sort(), readdirSync(dir('fr')).sort(), 'surface anglaise sans source française');
});

test('dictionnaires : une clé de l’app n’existe que dans un seul fichier app*.json', () => {
  const seen = new Map<string, string>();
  const twice: string[] = [];
  for (const file of readdirSync(dir('fr')).filter((f) => /^app(-[\w-]+)?\.json$/.test(f)))
    for (const key of Object.keys(read(path.join(dir('fr'), file)))) {
      if (seen.has(key)) twice.push(`${key} : ${seen.get(key)} et ${file}`);
      seen.set(key, file);
    }
  assert.deepEqual(twice, []);
});

test('dictionnaires : aucun français dans l’anglais', () => {
  const leftovers: string[] = [];
  for (const file of readdirSync(dir('en')).filter((f) => f.endsWith('.json'))) {
    const fr = read(path.join(dir('fr'), file));
    const en = read(path.join(dir('en'), file));
    for (const [key, value] of Object.entries(en)) {
      if (frenchIn(value)) leftovers.push(`${file} ${key} : ${value}`);
      else if (value === fr[key] && value.trim() && !SAME.has(value.replace(/\{\w+\}/g, '').trim()) && /[a-z]{3}/i.test(value))
        leftovers.push(`${file} ${key} : identique au français (« ${value} »)`);
    }
  }
  assert.deepEqual(leftovers, []);
});

test('traducteur : variables, pluriel, langue du système, montants', () => {
  const tr = translator({
    fr: { 'x.one': '{n} couleur', 'x.other': '{n} couleurs', hi: 'Bonjour {name}' },
    en: { 'x.one': '{n} colour', 'x.other': '{n} colours', hi: 'Hello {name}' },
  });
  assert.equal(tr.plural('fr', 'x', 0), '0 couleur');
  assert.equal(tr.plural('en', 'x', 0), '0 colours');
  assert.equal(tr.plural('en', 'x', 1), '1 colour');
  assert.equal(tr.text('en', 'hi', { name: 'Romain' }), 'Hello Romain');
  assert.equal(fill('{a} et {b}', { a: 1 }), '1 et {b}');
  assert.equal(langOf('fr-FR'), 'fr');
  assert.equal(langOf('en-US'), 'en');
  assert.equal(langOf('de'), 'en');
  assert.equal(langOf(undefined), 'en');
  // Français inchangé par rapport à l'affichage d'avant ; anglais symbole devant.
  assert.equal(moneyExact(999, 'EUR', 'fr'), '9,99 €');
  assert.equal(moneyExact(999, 'EUR', 'en'), '€9.99');
  assert.equal(money(500, 'EUR', 'fr'), '5 €');
  assert.equal(money(500, 'EUR', 'en'), '€5');
  assert.equal(moneyExact(12, 'USD', 'en'), '$0.12');
});

// --- 2. Texte accentué dans le code ---------------------------------------

// `/` ouvre une expression régulière après un opérateur, une parenthèse ou
// un mot-clé, jamais après une valeur (division).
function regexAllowed(before: string) {
  const prev = before.trimEnd();
  return !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(return|typeof|case|in|of|new|delete|void|throw)$/.test(prev);
}

// Retire les commentaires, garde les chaînes (pile pour les gabarits `${}`
// imbriqués). Repère du lot 0 : heuristique, pas un analyseur complet.
export function stripComments(src: string) {
  let out = '';
  const stack: ('code' | 'tpl')[] = ['code'];
  const depth: number[] = [0];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    const mode = stack[stack.length - 1];
    if (mode === 'tpl') {
      if (c === '\\') {
        out += c + (n ?? '');
        i += 2;
      } else if (c === '`') {
        stack.pop();
        out += c;
        i++;
      } else if (c === '$' && n === '{') {
        stack.push('code');
        depth.push(0);
        out += '${';
        i += 2;
      } else {
        out += c;
        i++;
      }
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const block = src.slice(i, end < 0 ? src.length : end + 2);
      out += block.replace(/[^\n]/g, '');
      i += block.length;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '`') {
      stack.push('tpl');
      out += c;
      i++;
    } else if (c === '/' && regexAllowed(out)) {
      // Littéral d'expression régulière : gardé tel quel (classes `[...]` comprises),
      // ses guillemets et backticks n'ouvrent pas de chaîne.
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== '\n' && (inClass || src[j] !== '/')) {
        if (src[j] === '\\') j++;
        else if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
    } else {
      if (stack.length > 1 && c === '{') depth[depth.length - 1]++;
      if (stack.length > 1 && c === '}') {
        if (depth[depth.length - 1] === 0) {
          stack.pop();
          depth.pop();
          out += c;
          i++;
          continue;
        }
        depth[depth.length - 1]--;
      }
      out += c;
      i++;
    }
  }
  return out;
}

// Serveur en ligne (lot 3) : liste explicite, jamais `server/` entier
// (node_modules, dist). Hors liste : `admin.ts` et `admin-ui.ts` (outil local
// de Romain, en français) et `i18n.ts` (module de traduction).
const SERVER = ['app', 'auth', 'billing', 'core', 'credits', 'db', 'index', 'ip-key', 'license', 'mail', 'oauth', 'passwords', 'relay', 'retention', 'withdrawal'];
// Site (lot 4) : composants, gabarit, scripts et pages anglaises. Hors liste :
// les pages françaises de `site/src/pages/` (le français y est le contenu),
// légales comprises.
const SITE = ['site/src/components', 'site/src/layouts', 'site/src/lib', 'site/src/scripts', 'site/src/pages/en'];
const SCANNED = ['app/client', 'app/shared', 'app/server', 'desktop/main.mjs', 'desktop/update-config.mjs', ...SERVER.map((f) => `server/${f}.ts`), ...SITE];
// Hors interface : le module de traduction lui-même (noms des langues) et les
// consignes au modèle dans les deux langues (contrôlées par tests/prompts.test.ts).
const EXCLUDED = new Set(['app/shared/i18n.ts', 'app/shared/i18n-core.ts', 'app/server/prompts.ts']);
// Fichiers pas encore traduits : aucun depuis le lot 2. Ne fait que rétrécir.
const PENDING = new Set<string>([]);

function sources(entry: string): string[] {
  const full = path.join(root, entry);
  if (statSync(full).isFile()) return [entry];
  return readdirSync(full, { withFileTypes: true }).flatMap((d) => {
    const rel = `${entry}/${d.name}`;
    if (d.isDirectory()) return d.name === 'ocean' || d.name === 'fonts' ? [] : sources(rel);
    return /\.(tsx?|mjs|astro)$/.test(d.name) ? [rel] : [];
  });
}

// Lignes de code (commentaires retirés) avec un accent ; `i18n-ignore` sur la
// ligne d'origine pour un cas voulu (motif d'expression régulière…).
export function accentedLines(src: string) {
  const raw = src.split('\n');
  return stripComments(src)
    .split('\n')
    .flatMap((line, i) => (ACCENT.test(line) && !raw[i]?.includes('i18n-ignore') ? [`${i + 1}: ${line.trim()}`] : []));
}

test('code : aucun texte accentué hors des dictionnaires (fichiers traduits)', () => {
  const found: string[] = [];
  const clean: string[] = [];
  for (const file of SCANNED.flatMap(sources)) {
    if (EXCLUDED.has(file)) continue;
    const lines = accentedLines(readFileSync(path.join(root, file), 'utf8'));
    if (PENDING.has(file)) {
      if (!lines.length) clean.push(file);
    } else found.push(...lines.map((l) => `${file}:${l}`));
  }
  assert.deepEqual(found, [], 'texte français dans un fichier traduit : passer par i18n/');
  assert.deepEqual(clean, [], 'fichier traduit encore dans PENDING : le retirer');
});

test('code : le repérage ignore les commentaires et garde les chaînes', () => {
  const src = [
    "// Réglages",
    "const a = 'https://x.fr'; // déjà",
    "const b = `${x ? `é` : ''}`;",
    "/* bloc",
    "   accentué */ const c = 1;",
    "<p>{/* ignoré */}Réessayer</p>",
    "const r = /['\"`]/; // apostrophe déjà vue",
    "const q = a / b; // division, pas une expression",
    "const s = 'é';",
  ].join('\n');
  assert.deepEqual(accentedLines(src), ["3: const b = `${x ? `é` : ''}`;", '6: <p>{}Réessayer</p>', "9: const s = 'é';"]);
});

// --- 3. Plugin Figma (lot 6) ---------------------------------------------

// Sans build : dictionnaires recopiés dans ui.html et code.js par
// scripts/plugin-i18n.mjs, jamais retouchés à la main.
test('plugin : textes recopiés dans ui.html et code.js identiques à i18n/*/plugin.json', async () => {
  const dicts = await pluginDicts();
  for (const file of TARGETS) {
    const src = readFileSync(file, 'utf8');
    const found = current(src);
    assert.ok(found, `${path.relative(root, file)} : marqueurs // i18n:start et // i18n:end absents`);
    assert.equal(found.text, block(dicts, found.indent, eolOf(src)), `${path.relative(root, file)} : relancer node scripts/plugin-i18n.mjs`);
  }
});

// Bloc généré retiré (il contient le français), lignes gardées pour les numéros.
test('plugin : aucun texte accentué dans ui.html et code.js hors du bloc généré', () => {
  const found: string[] = [];
  for (const file of TARGETS) {
    const src = readFileSync(file, 'utf8');
    const gen = current(src)!.text;
    const lines = accentedLines(src.replace(gen, gen.replace(/[^\n]/g, '')));
    found.push(...lines.map((l) => `${path.relative(root, file)}:${l}`));
  }
  assert.deepEqual(found, [], 'texte français dans le plugin : passer par i18n/*/plugin.json');
});

// Clés appelées par ui.html et code.js (`tr('…')`, `trn('base', n)`,
// `data-i18n*="…"`) : présentes en français et en anglais (`.one` et
// `.other` pour `trn`), mêmes variables ; et aucune clé du dictionnaire
// oubliée. Les clés sont repérées comme chaînes littérales `préfixe.nom` hors
// du bloc généré (une clé calculée échapperait au test : n'en écrire aucune).
test('plugin : clés appelées présentes dans les deux langues, aucune clé inutilisée', async () => {
  const { fr, en } = await pluginDicts();
  const prefixes = [...new Set(Object.keys(fr).map((k) => k.split('.')[0]))].join('|');
  const literal = new RegExp(`['"\`]((?:${prefixes})\\.[\\w.]+)['"\`]`, 'g');
  const used = new Set<string>();
  const missing: string[] = [];
  for (const file of TARGETS) {
    const src = readFileSync(file, 'utf8');
    const code = src.replace(current(src)!.text, '');
    const plural = new Set([...code.matchAll(/\btrn\(\s*'([\w.]+)'/g)].map((m) => m[1]));
    const keys = new Set([...code.matchAll(literal)].map((m) => m[1]));
    for (const m of code.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)) keys.add(m[1]);
    assert.ok(keys.size > 10, `${path.relative(root, file)} : clés non repérées`);
    for (const key of keys) {
      for (const k of plural.has(key) ? [`${key}.one`, `${key}.other`] : [key]) {
        used.add(k);
        if (!(k in fr) || !(k in en)) missing.push(`${path.relative(root, file)} : ${k}`);
        else assert.deepEqual(vars(en[k]), vars(fr[k]), `${k} : variables différentes`);
      }
    }
  }
  assert.deepEqual(missing, [], 'clé absente de i18n/*/plugin.json');
  assert.deepEqual(Object.keys(fr).filter((k) => !used.has(k)), [], 'clé de plugin.json jamais appelée');
});
