// Plugin DS-Studio, côté Figma. Écrit la dernière version acceptée de
// l'atelier (variables, composant Button) dans le fichier cible du projet, sur
// sa page dédiée seulement, et lit les composants du fichier pour les renvoyer
// à l'atelier. Il résume aussi la sélection pour l'assistant, en lecture
// seule. Aucun accès réseau ici : l'interface (ui.html) parle à l'atelier. Le transfert ne supprime ni ne renomme rien. Seule la remise à
// zéro, confirmée par Romain, supprime ce que DS-Studio a écrit (marqué).
figma.showUI(__html__, { width: 380, height: 620, themeColors: true });

// Collections, page et composants créés par DS-Studio portent cette marque.
// Ceux écrits avant la marque sont reconnus par leur nom, seulement si
// l'atelier a un reçu de transfert pour ce fichier (`known`).
const MARK = 'dsStudio';
const NAMES = ['Primitives', 'Tokens', 'Typography'];
// Textes (erreurs, rapport du transfert, description du Button) dans la
// langue choisie par l'interface (message `lang`, envoyé avant `init`).
// Jamais pour ce que l'atelier relit : noms des pages, collections,
// variables, composants et propriétés `Variant=…, State=…, Size=…`.
// i18n:start (généré par scripts/plugin-i18n.mjs depuis i18n/*/plugin.json)
const I18N = {"fr":{"ui.intro":"Écrit la dernière version acceptée de l’atelier dans ce fichier, renvoie ses composants à l’atelier, et répond aux questions sur le DS.","ui.addr":"Adresse de l’atelier","ui.code":"Code d’appairage (bouton « Figma » dans l’atelier)","ui.connect":"Connecter","ui.project":"Projet","ask.intro":"Poser une question sur le DS du projet ou sur la sélection. Il explique et conseille, il ne modifie rien.","ask.off":"Lenny indisponible : se connecter au compte dans les Réglages de DS-Studio.","ask.label":"Question","ask.placeholder":"Ce bouton respecte-t-il le DS ?","ask.share":"Envoyer la sélection (noms des calques, valeurs, polices, variables) avec la question","ask.privacy":"Chaque question part avec le DS du projet, sa doctrine et ses idées (et la sélection si la case est cochée) vers le serveur DS-Studio, puis OpenRouter et le fournisseur du modèle d’IA. DS-Studio n’en garde pas le contenu.","ask.privacyLink":"Confidentialité","ask.privacyUrl":"https://design-system-studio.fr/confidentialite/","ask.send":"Demander","ask.clear":"Effacer la conversation","ask.findings":"Écarts relevés dans la sélection :","ask.reading":"Lecture de la sélection…","ask.thinking":"Lenny réfléchit…","ask.thinkingLayers.one":"Lenny réfléchit ({n} calque envoyé)…","ask.thinkingLayers.other":"Lenny réfléchit ({n} calques envoyés)…","api.error":"Erreur {status}","connect.tooOld":"L’atelier répond à {addr} mais refuse ce plugin avant de le lire : cette version de DS-Studio est antérieure au contrat v{contract} du plugin. Mettre à jour DS-Studio (Réglages → Rechercher une mise à jour), ou lancer une version récente, puis réessayer.","connect.unreachable":"Atelier injoignable à {addr} : lancer DS-Studio (4310 : app installée ; 4311 : DS-Studio Dev) et vérifier l’adresse.","connect.done.one":"Connecté · {n} projet","connect.done.other":"Connecté · {n} projets","connect.refused":"Refusé par l’atelier : {message}","file.title":"Fichier ouvert","file.unknown":"non identifié","file.linked":"(lié)","file.target":"Cible du projet :","file.match":"c’est ce fichier","file.other":"autre fichier","file.noTarget":"Ce projet n’a pas de cible Figma : transfert impossible.","file.url":"Lien de ce fichier (Partager → Copier le lien)","file.confirmIdentify":"Ce lien est bien celui du fichier ouvert ici","file.identify":"Identifier ce fichier","file.confirmLink":"Ce fichier est bien la cible de {name}","file.link":"Lier ce fichier au projet","file.owned":"Ce fichier est déjà la cible de {name}.","file.confirmTarget":"« {file} » est bien le fichier de {name}","file.setTarget":"Faire de ce fichier la cible de {name}","file.needConfirmTarget":"Cocher la confirmation avant de faire de ce fichier la cible.","file.targetSet":"« {file} » est maintenant la cible de {name}.","file.needUrl":"Coller le lien de ce fichier (Partager → Copier le lien) avant de l’identifier.","file.needConfirmIdentify":"Cocher la confirmation avant d’identifier ce fichier.","file.needConfirmLink":"Cocher la confirmation avant de lier ce fichier.","transfer.title":"Transférer","transfer.version":"Version","transfer.findings.one":"{n} écart","transfer.findings.other":"{n} écarts","transfer.collection.one":"{name} : {n} variable · {modes}","transfer.collection.other":"{name} : {n} variables · {modes}","transfer.components":"Composants : {list}","transfer.none":"aucun","transfer.where":"Écrit dans la page « {page} » et ces trois collections. Rien n’est supprimé ni renommé.","transfer.already":"Déjà transférée le {date}.","transfer.button":"Transférer v{revision}","transfer.again":"Transférer v{revision} à nouveau","transfer.noVersion":"Aucune version acceptée : accepter une version dans l’atelier.","transfer.running":"Transfert en cours…","transfer.blocked":"Transfert impossible : {reason}","transfer.done":"v{revision} transférée : {created}, {updated}","transfer.created.one":"{n} variable créée","transfer.created.other":"{n} variables créées","transfer.updated.one":"{n} mise à jour","transfer.updated.other":"{n} mises à jour","transfer.built":", {list} construit","transfer.extra.one":" · {n} variable Figma hors version, conservée","transfer.extra.other":" · {n} variables Figma hors version, conservées","transfer.skipped":"\nÀ voir : {list}","components.title":"Envoyer les composants","components.intro":"Lit les composants de ce fichier (lecture seule) et les envoie à l’atelier comme fiches à relire. Rien n’est écrit sans passer par le diff.","components.wrongFile":"Ce fichier n’est pas celui de {name} : ouvrir son fichier cible pour envoyer ses composants.","components.noTarget":"{name} n’a pas de fichier cible : vérifier que « {file} » est bien le sien.","components.send":"Envoyer les composants de « {file} » à {name}","components.thisFile":"ce fichier","components.reading":"Lecture des composants du fichier…","components.done.one":"{n} fiche envoyée à l’atelier : l’ouvrir, bouton « Fiches reçues de Figma », puis relire le diff.","components.done.other":"{n} fiches envoyées à l’atelier : l’ouvrir, bouton « Fiches reçues de Figma », puis relire le diff.","reset.title":"Remettre à zéro","reset.intro":"Supprime de ce fichier ce que DS-Studio y a écrit (ses collections, leurs variables, la page « {page} »), rien d’autre. La liste s’affiche avant la confirmation.","reset.prepare":"Préparer la remise à zéro…","reset.listing":"Inventaire de ce que DS-Studio a écrit…","reset.nothing":"Rien à supprimer : DS-Studio n’a rien écrit dans ce fichier.","reset.heading":"Va être supprimé de ce fichier :","reset.collection.one":"Collection « {name} » : {n} variable","reset.collection.other":"Collection « {name} » : {n} variables","reset.page":"Page « {name} » : {layers}","reset.pageContent":"Contenu de la page « {name} » : {layers}","reset.layers.one":"{n} calque","reset.layers.other":"{n} calques","reset.including":", dont {list}","reset.unlink":"Les calques d’autres pages qui utilisent ces variables perdent le lien avec elles.","reset.elsewhere.one":"{n} instance posée sur d’autres pages restera, sans composant principal.","reset.elsewhere.other":"{n} instances posées sur d’autres pages resteront, sans composant principal.","reset.tip":"Conseil : avant, enregistrer une version (Fichier → Enregistrer dans l’historique des versions).","reset.confirm":"Je confirme la suppression","reset.delete":"Supprimer définitivement","reset.cancel":"Annuler","reset.needConfirm":"Cocher la confirmation avant de supprimer.","reset.running":"Remise à zéro en cours…","reset.done":"Remise à zéro faite : {items} supprimés. Historique des versions Figma pour revenir en arrière.","reset.doneCollections.one":"{n} collection","reset.doneCollections.other":"{n} collections","reset.doneVariables.one":"{n} variable","reset.doneVariables.other":"{n} variables","reset.donePage":"page « {page} »","code.keyNative":"Figma fournit déjà la clé de ce fichier : liaison inutile.","code.badLink":"Lien Figma attendu : https://www.figma.com/design/<fichier>/… (Partager → Copier le lien). Rien n’a été modifié.","code.noFile":"Fichier non identifié : le lier au projet. Rien n’a été modifié.","code.wrongFile":"Mauvais fichier : la cible de {project} est {target}, ce fichier est {file}. Rien n’a été modifié.","code.thisProject":"ce projet","code.protected":"La page cible est protégée. Rien n’a été modifié.","code.resetProtected":"La page DS-Studio est protégée. Rien n’a été supprimé.","code.quoted":"« {name} »","code.and":" et ","code.ownCollections.one":"sa propre collection {list}","code.ownCollections.other":"ses propres collections {list}","code.ownPage":"sa propre page « {name} »","code.foreign":"ce fichier a déjà {parts}. DS-Studio n’écrit pas dedans pour ne pas mélanger les deux DS.","code.refused":"Transfert refusé : {reason} Rien n’a été écrit.","code.typeMismatch":"{name} : {actual} dans Figma, {expected} attendu","code.aliasMissing":"{name} : alias {alias} introuvable","code.onlyButton":"{name} : seul Button est construit par le plugin, fiche à documenter à la main","code.fontMissing":"Police « {fonts} » absente de Figma : Button en Inter","code.noFont":"Aucune police utilisable (ni la police du projet, ni Inter).","code.variantKept":"Button : variante « {name} » conservée, absente de la version","code.when":"Quand : {text}","code.avoid":"Éviter : {text}","code.a11y":"Accessibilité : {text}","code.unreadableProps":"propriétés illisibles","code.noSelection":"Sélectionner au moins un calque, ou décocher l’envoi de la sélection."},"en":{"ui.intro":"Writes the app’s latest accepted version into this file, sends its components back to the app, and answers questions about the design system.","ui.addr":"App address","ui.code":"Pairing code (“Figma” button in the app)","ui.connect":"Connect","ui.project":"Project","ask.intro":"Ask about the project’s design system or the selection. Lenny explains and advises, and never changes anything.","ask.off":"Lenny unavailable: sign in to your account in DS-Studio Settings.","ask.label":"Your question","ask.placeholder":"Does this button follow the design system?","ask.share":"Send the selection (layer names, values, fonts, variables) with the question","ask.privacy":"Each question is sent with the project’s design system, its doctrine and its ideas (plus the selection if the box is ticked) to the DS-Studio server, then to OpenRouter and the AI model provider. DS-Studio doesn’t keep the content.","ask.privacyLink":"Privacy Policy","ask.privacyUrl":"https://design-system-studio.fr/en/privacy/","ask.send":"Ask","ask.clear":"Clear conversation","ask.findings":"Issues found in the selection:","ask.reading":"Reading the selection…","ask.thinking":"Lenny is thinking…","ask.thinkingLayers.one":"Lenny is thinking ({n} layer sent)…","ask.thinkingLayers.other":"Lenny is thinking ({n} layers sent)…","api.error":"Error {status}","connect.tooOld":"The app responds at {addr} but rejects this plugin before reading it: this DS-Studio version predates plugin contract v{contract}. Update DS-Studio (Settings → Check for updates), or run a recent version, then try again.","connect.unreachable":"App unreachable at {addr}: start DS-Studio (4310: installed app; 4311: DS-Studio Dev) and check the address.","connect.done.one":"Connected · {n} project","connect.done.other":"Connected · {n} projects","connect.refused":"Refused by the app: {message}","file.title":"Open file","file.unknown":"not identified","file.linked":"(linked)","file.target":"Project target:","file.match":"this file","file.other":"another file","file.noTarget":"This project has no Figma target: can’t send to Figma.","file.url":"Link to this file (Share → Copy link)","file.confirmIdentify":"This link is for the file open here","file.identify":"Identify this file","file.confirmLink":"This file is the target of {name}","file.link":"Link this file to the project","file.owned":"This file is already the target of {name}.","file.confirmTarget":"“{file}” is the file of {name}","file.setTarget":"Make this file the target of {name}","file.needConfirmTarget":"Tick the confirmation before making this file the target.","file.targetSet":"“{file}” is now the target of {name}.","file.needUrl":"Paste this file’s link (Share → Copy link) before identifying it.","file.needConfirmIdentify":"Tick the confirmation before identifying this file.","file.needConfirmLink":"Tick the confirmation before linking this file.","transfer.title":"Send to Figma","transfer.version":"Version","transfer.findings.one":"{n} issue","transfer.findings.other":"{n} issues","transfer.collection.one":"{name}: {n} variable · {modes}","transfer.collection.other":"{name}: {n} variables · {modes}","transfer.components":"Components: {list}","transfer.none":"none","transfer.where":"Written to the “{page}” page and these three collections. Nothing is deleted or renamed.","transfer.already":"Already sent on {date}.","transfer.button":"Send v{revision} to Figma","transfer.again":"Send v{revision} again","transfer.noVersion":"No accepted version: accept a version in the app.","transfer.running":"Sending to Figma…","transfer.blocked":"Can’t send: {reason}","transfer.done":"v{revision} sent: {created}, {updated}","transfer.created.one":"{n} variable created","transfer.created.other":"{n} variables created","transfer.updated.one":"{n} updated","transfer.updated.other":"{n} updated","transfer.built":", {list} built","transfer.extra.one":" · {n} Figma variable outside the version, kept","transfer.extra.other":" · {n} Figma variables outside the version, kept","transfer.skipped":"\nTo check: {list}","components.title":"Send components","components.intro":"Reads this file’s components (read only) and sends them to the app as component specs to review. Nothing is written without going through the diff.","components.wrongFile":"This file isn’t the file of {name}: open its target file to send its components.","components.noTarget":"{name} has no target file: check that “{file}” really is its file.","components.send":"Send components of “{file}” to {name}","components.thisFile":"this file","components.reading":"Reading the file’s components…","components.done.one":"{n} component spec sent to the app. Open the project, click “Component specs from Figma”, then review the diff.","components.done.other":"{n} component specs sent to the app. Open the project, click “Component specs from Figma”, then review the diff.","reset.title":"Reset","reset.intro":"Deletes what DS-Studio wrote in this file (its collections, their variables, the “{page}” page), nothing else. The list is shown before confirming.","reset.prepare":"Prepare reset…","reset.listing":"Listing what DS-Studio wrote…","reset.nothing":"Nothing to delete: DS-Studio hasn’t written anything in this file.","reset.heading":"Will be deleted from this file:","reset.collection.one":"“{name}” collection: {n} variable","reset.collection.other":"“{name}” collection: {n} variables","reset.page":"“{name}” page: {layers}","reset.pageContent":"Content of the “{name}” page: {layers}","reset.layers.one":"{n} layer","reset.layers.other":"{n} layers","reset.including":", including {list}","reset.unlink":"Layers on other pages that use these variables lose their link to them.","reset.elsewhere.one":"{n} instance placed on other pages will remain, without a main component.","reset.elsewhere.other":"{n} instances placed on other pages will remain, without a main component.","reset.tip":"Tip: save a version first (File → Save to version history).","reset.confirm":"I confirm the deletion","reset.delete":"Delete permanently","reset.cancel":"Cancel","reset.needConfirm":"Tick the confirmation before deleting.","reset.running":"Resetting…","reset.done":"Reset done: deleted {items}. Use Figma’s version history to go back.","reset.doneCollections.one":"{n} collection","reset.doneCollections.other":"{n} collections","reset.doneVariables.one":"{n} variable","reset.doneVariables.other":"{n} variables","reset.donePage":"the “{page}” page","code.keyNative":"Figma already provides this file’s key: no link needed.","code.badLink":"Figma link expected: https://www.figma.com/design/<file>/… (Share → Copy link). Nothing was changed.","code.noFile":"File not identified: link it to the project. Nothing was changed.","code.wrongFile":"Wrong file: the target of {project} is {target}, this file is {file}. Nothing was changed.","code.thisProject":"this project","code.protected":"The target page is protected. Nothing was changed.","code.resetProtected":"The DS-Studio page is protected. Nothing was deleted.","code.quoted":"“{name}”","code.and":" and ","code.ownCollections.one":"its own collection {list}","code.ownCollections.other":"its own collections {list}","code.ownPage":"its own page “{name}”","code.foreign":"this file already has {parts}. DS-Studio doesn’t write into them, so the two design systems never get mixed.","code.refused":"Sync refused: {reason} Nothing was written.","code.typeMismatch":"{name}: {actual} in Figma, {expected} expected","code.aliasMissing":"{name}: alias {alias} not found","code.onlyButton":"{name}: the plugin only builds Button, document this component spec by hand","code.fontMissing":"Font “{fonts}” not available in Figma: Button set in Inter","code.noFont":"No usable font (neither the project’s font nor Inter).","code.variantKept":"Button: variant “{name}” kept, not in the version","code.when":"When: {text}","code.avoid":"Avoid: {text}","code.a11y":"Accessibility: {text}","code.unreadableProps":"unreadable properties","code.noSelection":"Select at least one layer, or untick sending the selection."}};
// i18n:end
let lang = 'fr';
const tr = (key, vars) => {
  const s = I18N[lang][key] || I18N.fr[key] || key;
  return vars ? s.replace(/\{(\w+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all)) : s;
};
const owned = (x) => x.getPluginData(MARK) === '1';
const mark = (x) => x.setPluginData(MARK, '1');

// Clé du fichier : `figma.fileKey` n'existe que pour les plugins privés, pas
// pour un plugin de la Community. Le designer colle le lien du fichier ouvert
// (Partager → Copier le lien) une fois ; la clé est gardée dans le document.
const LINK = 'dsStudioFileKey';
const fileInfo = () => ({
  key: figma.fileKey || figma.root.getPluginData(LINK) || null,
  native: !!figma.fileKey,
  name: figma.root.name,
});
// Même règle que l'atelier (`figmaFileKey`, app/shared/project.ts) : lien de
// fichier Figma, ou clé seule.
function fileKeyOf(text) {
  const s = String(text || '').trim();
  const m = /^https:\/\/www\.figma\.com\/(?:design|file)\/([0-9a-zA-Z]{22,128})(?:[/?#]|$)/.exec(s);
  if (m) return m[1];
  return /^[0-9a-zA-Z]{22,128}$/.test(s) ? s : null;
}

figma.ui.onmessage = async (msg) => {
  try {
    if (msg.type === 'lang') {
      if (msg.lang === 'fr' || msg.lang === 'en') lang = msg.lang;
    } else if (msg.type === 'init')
      figma.ui.postMessage({
        type: 'init',
        settings: (await figma.clientStorage.getAsync('settings')) || {},
        file: fileInfo(),
      });
    else if (msg.type === 'save-settings') await figma.clientStorage.setAsync('settings', msg.settings);
    else if (msg.type === 'link-file') {
      if (figma.fileKey) throw new Error(tr('code.keyNative'));
      const key = fileKeyOf(msg.fileKey);
      if (!key) throw new Error(tr('code.badLink'));
      figma.root.setPluginData(LINK, key);
      figma.ui.postMessage({ type: 'file', file: fileInfo() });
    } else if (msg.type === 'transfer') figma.ui.postMessage({ type: 'transferred', report: await transfer(msg.payload, await receipt(msg.known)) });
    else if (msg.type === 'read-components') figma.ui.postMessage({ type: 'components', raw: await readComponents() });
    else if (msg.type === 'read-selection') figma.ui.postMessage({ type: 'selection', selection: await readSelection() });
    else if (msg.type === 'check') figma.ui.postMessage({ type: 'check', foreign: await foreign(msg.collections, msg.page, await receipt(msg.known)) });
    else if (msg.type === 'reset-plan') figma.ui.postMessage({ type: 'reset-plan', plan: await resetPlan(msg.target, await receipt(msg.known)) });
    else if (msg.type === 'reset') figma.ui.postMessage({ type: 'reset-done', removed: await reset(msg.target, await receipt(msg.known)) });
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e && e.message ? e.message : String(e) });
  }
};

// Le reçu de transfert de l'atelier (`known`) vaut pour le fichier que Figma
// identifie lui-même. Fichier lié à la main (lien collé, plugin Community) :
// sa clé n'est qu'une déclaration, le reçu ne compte que si DS-Studio a déjà
// laissé sa marque dans ce document. Sinon le lien de la cible, collé dans un
// autre fichier, ferait écrire puis supprimer dans les collections d'un autre
// DS (revue du 2026-11-13, n° 12).
async function receipt(known) {
  if (!known) return false;
  if (figma.fileKey) return true;
  return figma.root.children.some(owned) || (await figma.variables.getLocalVariableCollectionsAsync()).some(owned);
}

function guardFile(target, project) {
  const file = fileInfo();
  if (!file.key) throw new Error(tr('code.noFile'));
  if (file.key !== target.fileKey)
    throw new Error(tr('code.wrongFile', { project, target: target.fileKey, file: file.key }));
  if ((target.protectedPages || []).includes(target.page)) throw new Error(tr('code.protected'));
}

// Phrase d'explication si le fichier a déjà des collections ou une page de ces
// noms que DS-Studio n'a pas créées (sans reçu de transfert), sinon null.
async function foreign(names, pageName, known) {
  if (known) return null;
  const cols = (await figma.variables.getLocalVariableCollectionsAsync())
    .filter((x) => names.includes(x.name) && !owned(x))
    .map((x) => tr('code.quoted', { name: x.name }));
  const page = figma.root.children.find((x) => x.name === pageName && !owned(x));
  const parts = [];
  const and = tr('code.and');
  if (cols.length) parts.push(tr(cols.length > 1 ? 'code.ownCollections.other' : 'code.ownCollections.one', { list: cols.join(and) }));
  if (page) parts.push(tr('code.ownPage', { name: page.name }));
  return parts.length ? tr('code.foreign', { parts: parts.join(and) }) : null;
}

async function transfer(p, known) {
  guardFile(p.target, p.project);
  const report = { created: 0, updated: 0, extra: [], components: [], skipped: [] };

  // 0. Collections et page du même nom que DS-Studio n'a pas créées : on n'y écrit pas.
  const refused = await foreign(p.collections.map((c) => c.name), p.target.page, known);
  if (refused) throw new Error(tr('code.refused', { reason: refused }));
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  let page = figma.root.children.find((x) => x.name === p.target.page);

  // 1. Variables : collections et modes par nom, création ou mise à jour, alias en second passage.
  const locals = await figma.variables.getLocalVariablesAsync();
  const byName = {};
  const plan = [];
  for (const c of p.collections) {
    let col = collections.find((x) => x.name === c.name);
    if (!col) {
      col = figma.variables.createVariableCollection(c.name);
      col.renameMode(col.modes[0].modeId, c.modes[0]);
    }
    mark(col);
    const modeIds = {};
    for (const m of c.modes) {
      const found = col.modes.find((x) => x.name === m);
      modeIds[m] = found ? found.modeId : col.addMode(m);
    }
    if (c.name === 'Primitives') col.hiddenFromPublishing = true;
    const present = locals.filter((v) => v.variableCollectionId === col.id);
    const wanted = new Set(c.variables.map((v) => v.name));
    for (const v of present) if (!wanted.has(v.name)) report.extra.push(`${c.name}/${v.name}`);
    for (const spec of c.variables) {
      let v = present.find((x) => x.name === spec.name);
      if (v && v.resolvedType !== spec.type) {
        report.skipped.push(tr('code.typeMismatch', { name: `${c.name}/${spec.name}`, actual: v.resolvedType, expected: spec.type }));
        continue;
      }
      if (v) report.updated++;
      else {
        v = figma.variables.createVariable(spec.name, col, spec.type);
        report.created++;
      }
      v.scopes = spec.scopes;
      v.hiddenFromPublishing = spec.hidden;
      v.description = spec.description;
      byName[`${c.name}/${spec.name}`] = v;
      plan.push({ v, spec, modeIds });
    }
  }
  for (const { v, spec, modeIds } of plan)
    for (const [mode, value] of Object.entries(spec.values)) {
      if (value && typeof value === 'object' && 'alias' in value) {
        const target = byName[`${value.collection}/${value.alias}`];
        if (target) v.setValueForMode(modeIds[mode], figma.variables.createVariableAlias(target));
        else report.skipped.push(tr('code.aliasMissing', { name: spec.name, alias: value.alias }));
      } else v.setValueForMode(modeIds[mode], value);
    }

  // 2. Composants « figma » de la version, sur la page dédiée seulement.
  if (!page) {
    page = figma.createPage();
    page.name = p.target.page;
  }
  mark(page);
  await page.loadAsync();
  for (const doc of p.components || []) {
    if (doc.status !== 'figma') continue;
    if (doc.name === 'Button') await buildButton(page, doc, byName, p.fonts || [p.font], report);
    else report.skipped.push(tr('code.onlyButton', { name: doc.name }));
  }
  return report;
}

// Remise à zéro : uniquement ce que DS-Studio a écrit dans ce fichier (marque,
// ou nom connu si l'atelier a un reçu de transfert). Les autres pages et
// collections ne sont jamais lues pour suppression.
async function resetItems(target, known) {
  guardFile(target, tr('code.thisProject'));
  const collections = (await figma.variables.getLocalVariableCollectionsAsync()).filter(
    (c) => owned(c) || (known && NAMES.includes(c.name)),
  );
  const page = figma.root.children.find(owned) || (known ? figma.root.children.find((x) => x.name === target.page) : null) || null;
  if (page && (target.protectedPages || []).includes(page.name)) throw new Error(tr('code.resetProtected'));
  if (page) await page.loadAsync();
  return { collections, page };
}

async function resetPlan(target, known) {
  const { collections, page } = await resetItems(target, known);
  const components = page
    ? page.findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] }).filter((n) => !(n.type === 'COMPONENT' && n.parent.type === 'COMPONENT_SET'))
    : [];
  // Instances posées ailleurs : elles resteront, mais sans composant principal.
  let elsewhere = 0;
  for (const n of components)
    for (const c of n.type === 'COMPONENT_SET' ? n.children : [n])
      for (const i of await c.getInstancesAsync()) {
        let up = i.parent;
        while (up && up.type !== 'PAGE') up = up.parent;
        if (up !== page) elsewhere++;
      }
  return {
    collections: collections.map((c) => ({ name: c.name, variables: c.variableIds.length })),
    page: page ? { name: page.name, layers: page.children.length } : null,
    components: components.map((n) => n.name),
    elsewhere,
    onlyPage: !!page && figma.root.children.length === 1,
  };
}

async function reset(target, known) {
  const { collections, page } = await resetItems(target, known);
  const removed = { collections: [], variables: 0, page: null, components: [] };
  if (page) {
    removed.components = page
      .findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] })
      .filter((n) => !(n.type === 'COMPONENT' && n.parent.type === 'COMPONENT_SET'))
      .map((n) => n.name);
    // Une page seule ne peut pas être supprimée : on la vide.
    if (figma.root.children.length === 1) for (const n of [...page.children]) n.remove();
    else {
      if (figma.currentPage === page) await figma.setCurrentPageAsync(figma.root.children.find((x) => x !== page));
      removed.page = page.name;
      page.remove();
    }
  }
  for (const c of collections) {
    removed.collections.push(c.name);
    removed.variables += c.variableIds.length;
    c.remove();
  }
  return removed;
}

const token = (vars, name) =>
  vars['Tokens/' + name] || vars['Typography/' + name] || vars['Primitives/' + name] || null;
function paint(variable) {
  const base = { type: 'SOLID', color: { r: 0.5, g: 0.5, b: 0.5 } };
  return variable ? figma.variables.setBoundVariableForPaint(base, 'color', variable) : base;
}
function bind(node, field, variable, fallback) {
  if (variable) node.setBoundVariable(field, variable);
  else node[field] = fallback;
}
// Première police de la pile du projet que Figma connaît, sinon Inter (le
// rapport le dit).
async function pickFont(families, report) {
  const fonts = await figma.listAvailableFontsAsync();
  const wanted = families.filter(Boolean);
  for (const fam of [...wanted, 'Inter'])
    for (const style of ['Semi Bold', 'SemiBold', 'Medium', 'Bold', 'Regular']) {
      const f = fonts.find((x) => x.fontName.family === fam && x.fontName.style === style);
      if (f) {
        if (!wanted.includes(fam)) report.skipped.push(tr('code.fontMissing', { fonts: wanted.join(', ') }));
        await figma.loadFontAsync(f.fontName);
        return f.fontName;
      }
    }
  throw new Error(tr('code.noFont'));
}

function styleButton(comp, variant, state, vars, font) {
  const T = (n) => token(vars, n);
  comp.layoutMode = 'HORIZONTAL';
  comp.primaryAxisSizingMode = 'AUTO';
  comp.counterAxisSizingMode = 'AUTO';
  comp.primaryAxisAlignItems = 'CENTER';
  comp.counterAxisAlignItems = 'CENTER';
  for (const f of ['paddingTop', 'paddingBottom']) bind(comp, f, T('space/sm'), 12);
  for (const f of ['paddingLeft', 'paddingRight']) bind(comp, f, T('space/md'), 16);
  for (const f of ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'])
    bind(comp, f, T('radius/control'), 8);
  const hover = state === 'hover';
  const fill =
    variant === 'primary'
      ? T(hover ? 'bg/brand-hover' : 'bg/brand')
      : variant === 'secondary'
        ? T(hover ? 'bg/surface-hover' : 'bg/surface')
        : hover
          ? T('bg/surface-hover')
          : null;
  comp.fills = fill ? [paint(fill)] : [];
  const stroke = state === 'focus' ? T('border/focus') : variant === 'secondary' ? T('border/default') : null;
  comp.strokes = stroke ? [paint(stroke)] : [];
  comp.strokeAlign = 'INSIDE';
  bind(comp, 'strokeWeight', T(state === 'focus' ? 'border-width/medium' : 'border-width/thin'), state === 'focus' ? 2 : 1);
  comp.opacity = state === 'disabled' ? 0.4 : 1;
  let text = comp.findChild((n) => n.type === 'TEXT');
  if (!text) {
    text = figma.createText();
    comp.appendChild(text);
  }
  text.fontName = font;
  if (!text.characters) text.characters = 'Action';
  text.fills = [paint(T(variant === 'primary' ? 'text/on-brand' : variant === 'ghost' ? 'text/brand' : 'text/primary'))];
  const size = T('font/size/label');
  if (size) text.setBoundVariable('fontSize', size);
  else text.fontSize = 14;
}

async function buildButton(page, doc, vars, family, report) {
  const props = doc.props || {};
  const list = (k, d) => (props[k] && props[k].length ? props[k] : d);
  const font = await pickFont(family, report);
  let set = page.children.find((n) => n.type === 'COMPONENT_SET' && n.name === 'Button');
  // Libellés existants : leur police actuelle doit être chargée avant toute modification.
  if (set)
    for (const t of set.findAll((n) => n.type === 'TEXT'))
      if (t.fontName !== figma.mixed) await figma.loadFontAsync(t.fontName);
  const existing = new Map(set ? set.children.map((c) => [c.name, c]) : []);
  const nodes = [];
  for (const variant of list('Variant', ['primary']))
    for (const state of list('State', ['default']))
      for (const size of list('Size', ['md'])) {
        const name = `Variant=${variant}, State=${state}, Size=${size}`;
        let comp = existing.get(name);
        if (!comp) {
          comp = figma.createComponent();
          comp.name = name;
          (set || page).appendChild(comp);
        }
        existing.delete(name);
        styleButton(comp, variant, state, vars, font);
        nodes.push(comp);
      }
  for (const name of existing.keys()) report.skipped.push(tr('code.variantKept', { name }));
  if (!set) {
    const right = page.children.reduce((m, n) => Math.max(m, n.x + n.width), 0);
    set = figma.combineAsVariants(nodes, page);
    set.name = 'Button';
    set.x = right + 200;
    set.y = 0;
  }
  mark(set);
  // Grille : une colonne par état, une ligne par variante et taille.
  const states = list('State', ['default']).length;
  const w = Math.max(...nodes.map((n) => n.width)) + 24;
  const h = Math.max(...nodes.map((n) => n.height)) + 24;
  nodes.forEach((n, i) => {
    n.x = 24 + (i % states) * w;
    n.y = 24 + Math.floor(i / states) * h;
  });
  set.resizeWithoutConstraints(24 + states * w, 24 + Math.ceil(nodes.length / states) * h);
  // shortcut: description du Button dans la langue du plugin, relue telle quelle comme role ; revoir si l'app découpe la description
  set.description = [
    doc.role,
    doc.use && tr('code.when', { text: doc.use }),
    doc.avoid && tr('code.avoid', { text: doc.avoid }),
    doc.a11y && tr('code.a11y', { text: doc.a11y }),
  ]
    .filter(Boolean)
    .join('\n');
  report.components.push('Button');
}

// Lecture seule : composants de toutes les pages, propriétés et variables liées.
async function readComponents() {
  const names = new Map();
  const variableName = async (id) => {
    if (!names.has(id)) {
      const v = await figma.variables.getVariableByIdAsync(id);
      names.set(id, v ? v.name : null);
    }
    return names.get(id);
  };
  const out = [];
  for (const page of figma.root.children) {
    await page.loadAsync();
    const nodes = page
      .findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] })
      .filter((n) => !(n.type === 'COMPONENT' && n.parent && n.parent.type === 'COMPONENT_SET'));
    for (const n of nodes) {
      if (out.length >= 400) break;
      const props = {};
      const ignored = [];
      try {
        for (const [key, def] of Object.entries(n.componentPropertyDefinitions)) {
          const clean = key.replace(/#.*$/, '');
          if (def.type === 'VARIANT') props[clean] = def.variantOptions || [];
          else ignored.push(`${clean} (${def.type.toLowerCase()})`);
        }
      } catch (e) {
        ignored.push(tr('code.unreadableProps'));
      }
      const root = n.type === 'COMPONENT_SET' ? n.defaultVariant || n.children[0] : n;
      const ids = new Set();
      for (const node of [root, ...(root && 'findAll' in root ? root.findAll(() => true) : [])].slice(0, 400)) {
        for (const v of Object.values(node.boundVariables || {})) for (const a of [].concat(v)) if (a && a.id) ids.add(a.id);
        if ('fills' in node && Array.isArray(node.fills))
          for (const f of node.fills) if (f.boundVariables && f.boundVariables.color) ids.add(f.boundVariables.color.id);
      }
      const variables = [];
      for (const id of [...ids].slice(0, 60)) {
        const name = await variableName(id);
        if (name) variables.push(name);
      }
      out.push({ name: n.name, description: n.description || '', page: page.name, props, ignored, variables });
    }
  }
  return { source: `Figma ${figma.root.name}`.slice(0, 200), components: out };
}

// Lecture seule : résumé de la sélection pour l'assistant (tailles,
// espacements, rayon, couleurs, texte, variables liées), 60 calques au plus,
// 3 niveaux sous la sélection. Demandé seulement si Romain a coché l'envoi.
async function readSelection() {
  const selection = figma.currentPage.selection;
  if (!selection.length) throw new Error(tr('code.noSelection'));
  const names = new Map();
  const variableName = async (alias) => {
    const id = alias && alias.id;
    if (!id) return null;
    if (!names.has(id)) {
      const v = await figma.variables.getVariableByIdAsync(id);
      names.set(id, v ? v.name.slice(0, 120) : null);
    }
    return names.get(id);
  };
  const round = (x) => Math.round(x * 100) / 100;
  // `figma.mixed` (valeur différente selon les côtés ou les caractères) : ignoré.
  const value = async (node, field, boundField) => {
    const v = node[field];
    if (typeof v !== 'number' || !isFinite(v)) return undefined;
    const bound = (node.boundVariables || {})[boundField || field];
    return { v: round(v), var: await variableName([].concat(bound)[0]) };
  };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  async function describe(node, depth) {
    const d = { name: String(node.name).slice(0, 120), type: String(node.type).slice(0, 40), depth };
    if (typeof node.width === 'number') d.size = [round(node.width), round(node.height)];
    if (node.layoutMode && node.layoutMode !== 'NONE') {
      const gap = await value(node, 'itemSpacing');
      if (gap) d.gap = gap;
      const padding = [];
      for (const f of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) padding.push(await value(node, f));
      if (padding.every(Boolean)) d.padding = padding;
    }
    const radius = await value(node, 'cornerRadius', 'topLeftRadius');
    if (radius && radius.v) d.radius = radius;
    if (Array.isArray(node.fills)) {
      const fills = [];
      for (const p of node.fills)
        if (p.type === 'SOLID' && p.visible !== false && fills.length < 8)
          fills.push({ hex: hex(p.color), var: await variableName(p.boundVariables && p.boundVariables.color) });
      if (fills.length) d.fills = fills;
    }
    if (node.type === 'TEXT') {
      const text = { content: String(node.characters || '').slice(0, 80) };
      const size = await value(node, 'fontSize');
      if (size) text.size = size;
      if (node.fontName && node.fontName !== figma.mixed) {
        text.family = String(node.fontName.family).slice(0, 80);
        text.style = String(node.fontName.style).slice(0, 80);
      }
      d.text = text;
    }
    if (node.type === 'INSTANCE') {
      const main = await node.getMainComponentAsync();
      if (main)
        d.component = ((main.parent && main.parent.type === 'COMPONENT_SET' ? main.parent.name + ' · ' : '') + main.name).slice(0, 240);
    }
    return d;
  }
  const nodes = [];
  async function walk(node, depth) {
    if (nodes.length >= 60) return;
    nodes.push(await describe(node, depth));
    if (depth < 3 && 'children' in node) for (const child of node.children) await walk(child, depth + 1);
  }
  for (const node of selection) await walk(node, 0);
  return { file: String(figma.root.name).slice(0, 200), nodes };
}
