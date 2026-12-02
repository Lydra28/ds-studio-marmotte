// App desktop DS-Studio : le serveur de l'atelier tourne dans un processus
// utilitaire d'Electron, la fenêtre l'affiche comme le navigateur aujourd'hui.
// Installée : port 4310 (celui que le plugin Figma connaît), réglages dans
// %APPDATA%\DS-Studio. Depuis les sources (`npm run desktop`) : « DS-Studio Dev »,
// port 4311, réglages et dossier de projets à part, pour cohabiter avec l'app
// installée (le plugin a un champ d'adresse ; son manifeste autorise 4310 à 4312,
// 4312 restant aux tests). Aucun secret dans l'exe ; le `.env` du dossier des
// réglages reste lu s'il existe (jeton GitHub, usage avancé, jamais demandé à
// l'utilisateur) ; la session du compte DS-Studio vit dans `account.json` du même dossier.
import { app, BrowserWindow, dialog, Menu, session, shell, utilityProcess } from 'electron';
import electronUpdater from 'electron-updater';
import { promises as fs, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUpdateConfig } from './update-config.mjs';
import { decideLang, LANGS } from './lang-config.mjs';
import fr from '../i18n/fr/desktop.json' with { type: 'json' };
import en from '../i18n/en/desktop.json' with { type: 'json' };

const { autoUpdater } = electronUpdater;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = !app.isPackaged;
const appName = dev ? 'DS-Studio Dev' : 'DS-Studio';
const PORT = Number(process.env.DS_STUDIO_DESKTOP_PORT || (dev ? 4311 : 4310));
const atelier = `http://127.0.0.1:${PORT}`;
const icon = path.join(root, 'desktop/icon.png');

// Réglages : %APPDATA%\DS-Studio (Dev depuis les sources, ou dossier imposé par les tests).
app.setPath('userData', process.env.DS_STUDIO_USER_DATA || path.join(app.getPath('appData'), appName));
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
// En développement, le `.env` du dépôt ; installée, celui des réglages (facultatif).
const envFile = () => (app.isPackaged ? path.join(app.getPath('userData'), '.env') : path.join(root, '.env'));

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
async function readSettings() {
  return readJson(settingsFile()) ?? {};
}
// Écriture par fichier temporaire puis renommage : le serveur local (langue,
// app/server/lang.ts) ne lit jamais un settings.json à moitié écrit.
async function writeSettings(settings) {
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  const temporary = `${settingsFile()}-${process.pid}-${Date.now()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(settings, null, 2));
  await fs.rename(temporary, settingsFile());
}

// Langue de l'interface (version anglaise) : posée au premier lancement
// d'après le système, gardée ensuite ; règles dans desktop/lang-config.mjs.
// Le sélecteur de Réglages la change par le serveur local (même fichier).
async function ensureLang() {
  const existed = existsSync(settingsFile());
  const settings = existed ? readJson(settingsFile()) : {};
  const readable = !!settings && typeof settings === 'object' && !Array.isArray(settings);
  const { lang, write } = decideLang({
    existed,
    readable,
    stored: readable ? settings.lang : undefined,
    forced: process.env.DS_STUDIO_LANG,
    system: app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
  });
  if (write) await writeSettings({ ...settings, lang });
}

// Textes de l'app (dialogues, menus) : langue relue dans settings.json à
// chaque texte, le sélecteur de Réglages la change en cours de route (serveur
// local). Absente : DS_STUDIO_LANG, sinon français (comme app/server/lang.ts).
// Variables `{nom}` comme `fill` d'app/shared/i18n.ts.
const DICTS = { fr, en };
function currentLang() {
  const stored = readJson(settingsFile())?.lang;
  const forced = process.env.DS_STUDIO_LANG;
  return LANGS.includes(stored) ? stored : LANGS.includes(forced) ? forced : 'fr';
}
function tr(key, vars) {
  const text = DICTS[currentLang()][key] ?? fr[key] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all)) : text;
}

// Dossier des projets : choisi une fois, gardé. Le dossier par défaut reçoit
// l'exemple Marmotte s'il est vide, pour ne pas ouvrir un atelier nu.
async function chooseProjects(cancelKey) {
  const fallback = path.join(app.getPath('documents'), appName);
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: appName,
    message: tr('desktop.projects.message'),
    detail: tr('desktop.projects.detail', { fallback }),
    buttons: [tr('desktop.projects.default'), tr('desktop.projects.choose'), tr(cancelKey)],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 2) return null;
  let folder = fallback;
  if (response === 1) {
    const picked = await dialog.showOpenDialog({ title: tr('desktop.projects.pickTitle'), properties: ['openDirectory', 'createDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    folder = picked.filePaths[0];
  }
  await fs.mkdir(folder, { recursive: true });
  const entries = (await fs.readdir(folder)).filter((n) => !n.startsWith('.'));
  // Garde : un dossier plein sans aucun projet (le Bureau, Documents…) est
  // sûrement une erreur de clic ; un projet = un sous-dossier avec son jeu de tokens.
  const projects = entries.filter((n) => existsSync(path.join(folder, n, 'design-system.tokens.json')));
  if (entries.length && !projects.length) {
    const { response: again } = await dialog.showMessageBox({
      type: 'warning',
      title: appName,
      message: tr('desktop.projects.emptyMessage'),
      detail: tr('desktop.projects.emptyDetail', { folder }),
      buttons: [tr('desktop.projects.chooseOther'), tr('desktop.projects.useAnyway'), tr(cancelKey)],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (again === 0) return chooseProjects(cancelKey);
    if (again === 2) return null;
  }
  if (!entries.length && existsSync(path.join(root, 'projects/marmotte')))
    await fs.cp(path.join(root, 'projects/marmotte'), path.join(folder, 'marmotte'), { recursive: true });
  await writeSettings({ ...(await readSettings()), projects: folder });
  return folder;
}

let server;
let window;
let quitting = false;
// Brouillon non validé (sessionStorage, perdu à la fermeture ; choix de Romain
// du 2026-11-18) : question posée par `mayLeave` avant de fermer la fenêtre,
// de quitter, d'installer une mise à jour ou de changer de dossier, donc
// toujours avant d'arrêter le serveur. `leaving` = départ accepté (réponse
// « Continuer » ou aucun brouillon) : plus de question pour ce départ.
let leaving = false;
let asking = null;
const DRAFT_READ_MS = 1500;
const live = () => !!window && !window.isDestroyed();
function askLeave() {
  const options = {
    type: 'warning',
    title: appName,
    message: tr('desktop.leave.message'),
    detail: tr('desktop.leave.detail'),
    buttons: [tr('desktop.leave.continue'), tr('desktop.leave.stay')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  return (live() ? dialog.showMessageBoxSync(window, options) : dialog.showMessageBoxSync(options)) === 0;
}
// Page figée ou absente : pas de réponse dans le délai = pas de brouillon lisible.
async function pageHasDraft() {
  if (!live()) return false;
  try {
    const read = window.webContents.executeJavaScript('window.__dsHasDraft?.() === true');
    const late = new Promise((resolve) => setTimeout(() => resolve(false), DRAFT_READ_MS));
    return (await Promise.race([read, late])) === true;
  } catch {
    return false;
  }
}
// Une seule question à la fois ; ne rejette jamais (une erreur n'empêche pas de partir).
function mayLeave() {
  if (leaving) return Promise.resolve(true);
  asking ??= (async () => {
    try {
      if ((await pageHasDraft()) && live() && !askLeave()) return false;
    } catch {
      /* Question impossible : départ laissé libre. */
    }
    leaving = true;
    return true;
  })().finally(() => (asking = null));
  return asking;
}

// Mises à jour automatiques (electron-updater) : flux décrit par
// desktop/build/update.json (écrit au build), vérification au lancement puis
// toutes les 6 h, téléchargement en arrière-plan, jamais de redémarrage forcé.
// L'état est poussé au serveur, qui le montre dans Réglages.
const updateConfig = resolveUpdateConfig({
  platform: process.platform,
  packaged: app.isPackaged,
  build: readJson(path.join(root, 'desktop/build/update.json')),
});
let updateState = {
  status: updateConfig.enabled ? 'idle' : 'disabled',
  version: app.getVersion(),
  channel: updateConfig.channel,
  reason: updateConfig.reason,
  available: null,
  progress: null,
  message: null,
  checkedAt: null,
};
function setUpdate(patch) {
  updateState = { ...updateState, ...patch };
  server?.postMessage({ type: 'desktop-state', update: updateState });
}
if (updateConfig.enabled) {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;
  autoUpdater.setFeedURL({ provider: 'generic', url: updateConfig.url, channel: updateConfig.channel });
  autoUpdater.on('checking-for-update', () => setUpdate({ status: 'checking', message: null }));
  autoUpdater.on('update-available', (info) => setUpdate({ status: 'downloading', available: info.version, progress: 0 }));
  autoUpdater.on('update-not-available', () =>
    setUpdate({ status: 'up-to-date', available: null, progress: null, checkedAt: new Date().toISOString() }),
  );
  autoUpdater.on('download-progress', (p) => setUpdate({ status: 'downloading', progress: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) =>
    setUpdate({ status: 'ready', available: info.version, progress: 100, checkedAt: new Date().toISOString() }),
  );
  autoUpdater.on('error', (e) => setUpdate({ status: 'error', message: e?.message || tr('desktop.update.failed') }));
}
async function checkUpdates() {
  if (!updateConfig.enabled || updateState.status === 'checking' || updateState.status === 'downloading') return;
  try {
    await autoUpdater.checkForUpdates();
  } catch (e) {
    setUpdate({ status: 'error', message: e?.message || tr('desktop.update.failed') });
  }
}
async function installUpdate() {
  if (updateState.status !== 'ready' || quitting) return;
  if (!(await mayLeave()) || quitting) return;
  quitting = true;
  try {
    await stopServer();
    autoUpdater.quitAndInstall();
  } catch (e) {
    quitting = leaving = false;
    setUpdate({ status: 'error', message: e?.message || tr('desktop.update.failed') });
  }
}

// Fenêtres cachées (captures du Mur, lecture des styles) : un site tiers s'y
// charge, dans une session à part (aucun cookie de l'atelier). Electron accorde
// toute permission à une session sans gestionnaire et laisse `window.open`
// créer une fenêtre : ici rien n'est accordé, rien ne se télécharge, aucune
// fenêtre fille (revue du 2026-11-13, n° 3).
const CAPTURE_PARTITION = 'ds-capture';
function lockCaptureSession() {
  const captures = session.fromPartition(CAPTURE_PARTITION);
  captures.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  captures.setPermissionCheckHandler(() => false);
  captures.setDevicePermissionHandler(() => false);
  captures.on('will-download', (event) => event.preventDefault());
  // Toute page de cette session, fenêtre fille comprise si une garde sautait.
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session === captures) contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

// Captures du Mur des DA.
async function capture(url) {
  if (!/^https?:\/\//.test(url)) throw new Error(tr('desktop.capture.badUrl'));
  const page = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: { partition: CAPTURE_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true },
  });
  try {
    await Promise.race([page.loadURL(url), new Promise((_, reject) => setTimeout(() => reject(new Error(tr('desktop.capture.slow'))), 20_000))]);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return (await page.webContents.capturePage()).toJPEG(62);
  } finally {
    page.destroy();
  }
}

// Lecture des styles d'un site (lot 5) : même fenêtre cachée que les captures,
// script fourni par le serveur (PAGE_SCRIPT), lu à 1280 px puis à 390 px.
// Le résultat est revalidé côté serveur (la page peut le trafiquer).
async function extract(url, script) {
  if (!/^https?:\/\//.test(url)) throw new Error(tr('desktop.capture.badUrl'));
  if (typeof script !== 'string' || !script) throw new Error(tr('desktop.capture.noScript'));
  const page = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    useContentSize: true,
    webPreferences: { partition: CAPTURE_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true },
  });
  const late = (ms, message) => new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms));
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await Promise.race([page.loadURL(url), late(20_000, tr('desktop.capture.slow'))]);
    await pause(1200);
    const desktop = await Promise.race([page.webContents.executeJavaScript(script), late(10_000, tr('desktop.capture.readSlow'))]);
    page.setContentSize(390, 844);
    await pause(800);
    const mobile = await Promise.race([page.webContents.executeJavaScript(script), late(10_000, tr('desktop.capture.readSlow'))]);
    return { desktop, mobile };
  } finally {
    page.destroy();
  }
}

// Actions demandées depuis la vue Réglages de l'atelier.
const desktopActions = {
  'choose-projects': () => changeProjects(),
  'check-update': () => checkUpdates(),
  'install-update': () => installUpdate(),
};

function startServer(projects) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(root, 'desktop/build/server.mjs'), [], {
      serviceName: 'DS-Studio serveur',
      stdio: 'pipe',
      env: {
        ...process.env,
        DS_STUDIO_ROOT: root,
        DS_STUDIO_PROJECTS: projects,
        DS_STUDIO_ENV_FILE: envFile(),
        DS_STUDIO_SETTINGS_DIR: app.getPath('userData'),
        DS_STUDIO_APP_NAME: appName,
        DS_STUDIO_APP_VERSION: app.getVersion(),
        PORT: String(PORT),
      },
    });
    let log = '';
    child.stdout?.on('data', (d) => (log += d));
    child.stderr?.on('data', (d) => (log += d));
    child.on('message', (message) => {
      if (message?.type === 'ready') {
        child.postMessage({ type: 'desktop-state', update: updateState });
        resolve(child);
      }
      if (message?.type === 'capture')
        capture(message.url).then(
          (data) => child.postMessage({ type: 'capture-result', id: message.id, data: new Uint8Array(data) }),
          (e) => child.postMessage({ type: 'capture-result', id: message.id, error: e.message }),
        );
      if (message?.type === 'extract')
        extract(message.url, message.script).then(
          (inventory) => child.postMessage({ type: 'extract-result', id: message.id, inventory }),
          (e) => child.postMessage({ type: 'extract-result', id: message.id, error: e.message }),
        );
      if (message?.type === 'desktop' && desktopActions[message.action]) void desktopActions[message.action]();
    });
    child.once('exit', (code) => {
      if (server === child) server = undefined;
      // Code de sortie gardé : EXIT_BUSY dit « déjà utilisé » sans lire le texte.
      reject(Object.assign(new Error(log.trim() || tr('desktop.start.stopped', { code })), { exitCode: code }));
    });
  });
}

// Sortie « port ou dossier déjà utilisé » du serveur local (EXIT_BUSY d'app/server/index.ts).
const EXIT_BUSY = 3;

function stopServer() {
  const child = server;
  server = undefined;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.postMessage({ type: 'stop' });
  });
}

async function run(projects) {
  try {
    server = await startServer(projects);
  } catch (e) {
    const busy = e.exitCode === EXIT_BUSY;
    dialog.showErrorBox(
      tr('desktop.start.title', { app: appName }),
      busy ? tr('desktop.start.busy', { port: PORT, message: e.message }) : e.message,
    );
    app.quit();
    return false;
  }
  return true;
}

function openWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: appName,
    icon,
    backgroundColor: '#0b0b0c',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.once('ready-to-show', () => window.show());
  // Menus refaits à chaque chargement : un changement de langue dans Réglages
  // recharge la page, les menus suivent.
  window.webContents.on('did-finish-load', () => Menu.setApplicationMenu(menu()));
  // Liens externes (PR GitHub, docs) dans le navigateur ; la fenêtre reste sur l'atelier.
  const external = (url) => /^https?:\/\//.test(url) && void shell.openExternal(url);
  window.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`${atelier}/`)) return;
    event.preventDefault();
    external(url);
  });
  // Le titre de la page est « DS-Studio » : l'app Dev garde son nom à elle.
  window.on('page-title-updated', (event) => {
    event.preventDefault();
    window.setTitle(appName);
  });
  // Croix : fermeture retenue le temps de la question (indépendante d'un clic
  // préalable dans la page, que le beforeunload de Chromium exigerait).
  window.on('close', (event) => {
    if (leaving) return;
    event.preventDefault();
    void mayLeave().then((ok) => ok && window?.close());
  });
  // Le refus de la page (`draft-guard.ts`, utile dans un navigateur) est
  // ignoré ici : la question a déjà été posée par `mayLeave`, et un
  // rechargement garde le brouillon de la session.
  window.webContents.on('will-prevent-unload', (event) => event.preventDefault());
  window.on('closed', () => (window = undefined));
  void window.loadURL(`${atelier}/`);
}

async function changeProjects() {
  if (quitting) return;
  const folder = await chooseProjects('desktop.cancel');
  if (!folder || quitting) return;
  if (!(await mayLeave()) || quitting) return;
  try {
    await stopServer();
    if (await run(folder)) await window?.loadURL(`${atelier}/`);
  } catch {
    /* Chargement interrompu : la fenêtre reste, rien d'autre à faire. */
  } finally {
    if (!quitting) leaving = false;
  }
}

function menu() {
  return Menu.buildFromTemplate([
    {
      label: tr('desktop.menu.file'),
      submenu: [
        { label: tr('desktop.menu.settings'), click: () => window?.loadURL(`${atelier}/#/reglages`) },
        { label: tr('desktop.menu.changeFolder'), click: () => void changeProjects() },
        { label: tr('desktop.menu.checkUpdate'), enabled: updateConfig.enabled, click: () => void checkUpdates() },
        { label: tr('desktop.menu.openSettings'), click: () => void shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: tr('desktop.quit') },
      ],
    },
    { role: 'editMenu', label: tr('desktop.menu.edit') },
    {
      label: tr('desktop.menu.view'),
      submenu: [
        { role: 'reload', label: tr('desktop.menu.reload') },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: tr('desktop.menu.devTools') }]),
        { type: 'separator' },
        { role: 'resetZoom', label: tr('desktop.menu.resetZoom') },
        { role: 'zoomIn', label: tr('desktop.menu.zoomIn') },
        { role: 'zoomOut', label: tr('desktop.menu.zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tr('desktop.menu.fullscreen') },
      ],
    },
  ]);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    // Aucune permission (caméra, micro, notifications…) sauf l'écriture dans le
    // presse-papiers (bouton « Copier » de l'export) ; jamais sa lecture.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(permission === 'clipboard-sanitized-write'),
    );
    lockCaptureSession();
    await ensureLang();
    Menu.setApplicationMenu(menu());
    const projects =
      process.env.DS_STUDIO_PROJECTS || (await readSettings()).projects || (await chooseProjects('desktop.quit'));
    if (!projects) return app.quit();
    if (await run(projects)) {
      openWindow();
      if (updateConfig.enabled) {
        setTimeout(() => void checkUpdates(), 5_000);
        setInterval(() => void checkUpdates(), 6 * 60 * 60 * 1000);
      }
    }
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting || !server) return;
    event.preventDefault();
    void mayLeave()
      .then(async (ok) => {
        if (!ok || quitting) return;
        quitting = true;
        try {
          await stopServer();
        } finally {
          app.quit();
        }
      })
      .catch(() => {});
  });
}
