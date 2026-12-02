import { test, expect, _electron as electron } from '@playwright/test';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { resolveUpdateConfig } from '../../desktop/update-config.mjs';
import { updateReason } from '../../app/server/desktop.js';

// Fumée de l'app desktop : serveur embarqué, projets d'un dossier jetable,
// réglages isolés, port de test (4312). Aucune clé : OpenRouter et GitHub coupés.
const PORT = 4312;
const free = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.createServer().once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

// L'app empaquetée est copiée hors du dépôt avant d'être lancée : depuis
// release/, Node remonte jusqu'à studio/node_modules et masque une dépendance
// absente du paquet (electron-updater manquant dans l'app installée, 2026-10-30).
async function isolate(exe: string, temp: string) {
  const source = path.resolve(exe);
  let unpacked = path.dirname(source);
  while (path.basename(path.dirname(unpacked)) !== 'release') {
    const parent = path.dirname(unpacked);
    if (parent === unpacked) throw new Error(`DS_STUDIO_EXE doit pointer dans release/ : ${exe}`);
    unpacked = parent;
  }
  const copy = path.join(temp, 'app');
  await fs.cp(unpacked, copy, { recursive: true, verbatimSymlinks: true });
  return path.join(copy, path.relative(unpacked, source));
}

test('app desktop : ouvre l’atelier, un projet, puis rend le port en quittant', async () => {
  test.setTimeout(180_000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-desktop-'));
  const projects = path.join(temp, 'projets');
  await fs.cp('projects/marmotte', path.join(projects, 'marmotte'), {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}.ds-studio`),
  });
  // DS_STUDIO_EXE : l'exe empaqueté (release/win-unpacked/DS-Studio.exe) au lieu des sources.
  const exe = process.env.DS_STUDIO_EXE ? await isolate(process.env.DS_STUDIO_EXE, temp) : undefined;
  // Linux en CI : le bac à sable setuid de Chromium n'est pas installable sur le
  // runner ; la fenêtre garde son propre bac à sable (webPreferences.sandbox).
  const exeArgs = exe && process.platform === 'linux' ? ['--no-sandbox'] : [];
  const app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(exe), args: exeArgs } : { args: ['desktop/main.mjs'] }),
    env: {
      ...process.env,
      DS_STUDIO_PROJECTS: projects,
      DS_STUDIO_USER_DATA: path.join(temp, 'reglages'),
      DS_STUDIO_DESKTOP_PORT: String(PORT),
      // Textes vérifiés en français ; la langue du système du runner (anglais en CI) ne joue pas.
      DS_STUDIO_LANG: 'fr',
      DS_STUDIO_API_URL: 'http://127.0.0.1:9',
      GITHUB_TOKEN: '',
    },
  });
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle(/DS-Studio/);
    // Réglages : l'app se décrit (version, dossier choisi, mises à jour) et
    // propose ses actions. Mises à jour : même décision que l'app
    // (desktop/update-config.mjs, flux écrit au build dans desktop/build/update.json) :
    // désactivées depuis les sources, sans flux ou sur Mac non signé ; sinon
    // l'app part vérifier le flux (CI de release : flux R2 réel).
    const settings = await (await page.request.get(`http://127.0.0.1:${PORT}/api/settings`)).json();
    expect(settings.desktop).toBe(true);
    expect(settings.app.name).toBe(exe ? 'DS-Studio' : 'DS-Studio Dev');
    expect(settings.app.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(settings.projects).toBe(projects);
    const build = JSON.parse(await fs.readFile('desktop/build/update.json', 'utf8').catch(() => 'null'));
    const updates = resolveUpdateConfig({ platform: process.platform, packaged: !!exe, build });
    if (updates.enabled) {
      expect(['idle', 'checking', 'downloading', 'up-to-date', 'error']).toContain(settings.update?.status);
    } else {
      expect(settings.update?.status).toBe('disabled');
      expect(settings.update?.reason).toBe(updateReason(updates.reason));
    }
    expect(JSON.stringify(settings)).not.toMatch(/sk-|ghp_|OPENROUTER|GITHUB_TOKEN/);
    // Premier lancement : la pop-in d'accueil (Onboarding.tsx) couvre l'atelier
    // et intercepte les clics ; on la ferme comme un utilisateur.
    await expect(page.getByRole('dialog', { name: 'Compte DS-Studio' })).toBeVisible();
    await page.getByRole('button', { name: 'Fermer la présentation' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Réglages' }).click();
    // Dossier des projets replié dans « Avancé » (cadrage navigation du 2026-11-14).
    await page.locator('summary', { hasText: 'Avancé' }).click();
    await expect(page.getByRole('button', { name: 'Changer de dossier…' })).toBeVisible();
    if (updates.enabled) {
      await expect(page.getByRole('button', { name: 'Rechercher une mise à jour' })).toBeVisible();
    } else {
      await expect(page.getByText(updateReason(updates.reason) ?? '')).toBeVisible();
    }
    await page.getByRole('button', { name: '← Retour' }).click();
    await page.getByRole('button', { name: /Marmotte r\d+/ }).click();
    await expect(page.locator('.bar .project')).toHaveText('Marmotte');
    // La fenêtre est isolée : aucun accès Node côté page.
    expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    // Rien d'autre que l'atelier dans la fenêtre (file: : refusé sans ouvrir de navigateur).
    await page.evaluate(() => (location.href = 'file:///'));
    await expect(page).toHaveURL(new RegExp(`^http://127\.0\.0\.1:${PORT}/`));
    // Fenêtres cachées du Mur et de l'extraction (session `ds-capture`) : un
    // site tiers s'y charge. Aucune permission, aucune fenêtre fille (revue du
    // 2026-11-13, n° 3 : sans gestionnaire, Electron accorde tout). Page de
    // l'atelier : contexte sûr, comme un site en https.
    const hidden = await app.evaluate(async ({ BrowserWindow }, url) => {
      const before = BrowserWindow.getAllWindows().length;
      const view = new BrowserWindow({ show: false, webPreferences: { partition: 'ds-capture', sandbox: true, offscreen: true } });
      try {
        await view.loadURL(url);
        const js = (code: string) => view.webContents.executeJavaScript(code, true) as Promise<unknown>;
        return {
          notification: await js('Notification.requestPermission()'),
          camera: await js("navigator.permissions.query({ name: 'camera' }).then((p) => p.state)"),
          popup: await js("window.open('about:blank') === null"),
          windows: BrowserWindow.getAllWindows().length - before - 1,
          // Les deux appels qu'utilisent `capture` et `extract` de main.mjs (`capturePage`,
          // `executeJavaScript` ci-dessus) marchent dans la session verrouillée ; les
          // fonctions elles-mêmes, qui exigent une adresse publique, restent à la recette.
          captured: !(await view.webContents.capturePage()).isEmpty(),
          // Téléchargement : annulé par la session avant tout dialogue.
          download: await new Promise<string>((resolve) => {
            const late = setTimeout(() => resolve('aucun événement'), 5000);
            view.webContents.session.once('will-download', (event) => {
              clearTimeout(late);
              resolve(event.defaultPrevented ? 'annulé' : 'accepté');
            });
            view.webContents.downloadURL(url);
          }),
        };
      } finally {
        view.destroy();
      }
    }, `http://127.0.0.1:${PORT}/`);
    expect(hidden).toEqual({ notification: 'denied', camera: 'denied', popup: true, windows: 0, captured: true, download: 'annulé' });
  } finally {
    await app.close();
  }
  await expect.poll(() => free(PORT)).toBe(true);
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
});
