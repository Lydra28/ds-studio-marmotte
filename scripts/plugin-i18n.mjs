// Textes du plugin Figma (version anglaise, lot 6) : le plugin n'a pas de
// build, ses dictionnaires i18n/{fr,en}/plugin.json (seule source) sont
// recopiés dans figma-plugin/ui.html et figma-plugin/code.js entre les
// marqueurs `// i18n:start` et `// i18n:end`. Jamais retouché à la main :
// tests/i18n.test.ts échoue si un bloc diffère des JSON.
// Usage : node scripts/plugin-i18n.mjs   (après tout changement de plugin.json)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TARGETS = ['figma-plugin/ui.html', 'figma-plugin/code.js'].map((f) => path.join(root, f));
const START = '// i18n:start';
const END = '// i18n:end';

export async function pluginDicts() {
  const read = async (lang) => JSON.parse(await fs.readFile(path.join(root, 'i18n', lang, 'plugin.json'), 'utf8'));
  return { fr: await read('fr'), en: await read('en') };
}

// Bloc généré, indenté comme la ligne du marqueur de début, avec les fins de
// ligne du fichier (CRLF sous Windows avec autocrlf).
export const block = (dicts, indent = '', eol = '\n') =>
  `${START} (généré par scripts/plugin-i18n.mjs depuis i18n/*/plugin.json)${eol}${indent}const I18N = ${JSON.stringify(dicts)};${eol}${indent}${END}`;
export const eolOf = (src) => (src.includes('\r\n') ? '\r\n' : '\n');

// Contenu actuel entre les marqueurs (null si absents).
export function current(src) {
  const re = /^([ \t]*)\/\/ i18n:start[^\n]*\n[\s\S]*?\/\/ i18n:end/m;
  const m = re.exec(src);
  return m ? { text: m[0].slice(m[1].length), indent: m[1] } : null;
}

export function inline(src, dicts) {
  const found = current(src);
  if (!found) throw new Error('Marqueurs // i18n:start et // i18n:end absents');
  return src.replace(found.text, () => block(dicts, found.indent, eolOf(src)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dicts = await pluginDicts();
  for (const file of TARGETS) {
    const src = await fs.readFile(file, 'utf8');
    const next = inline(src, dicts);
    if (next !== src) await fs.writeFile(file, next);
    console.log(`${path.relative(root, file)} : ${next === src ? 'inchangé' : 'mis à jour'}`);
  }
}
