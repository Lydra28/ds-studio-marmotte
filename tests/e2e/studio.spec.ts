import { PLUGIN_CONTRACT } from '../../app/server/plugin.js';
import { test, expect, type Page } from '@playwright/test';
import { expectNoFrench } from './french.js';

// Parcours de l'atelier sur une copie jetable de l'instance Marmotte
// (scripts/e2e-server.mjs). Les tests partagent un serveur : chacun part de
// la révision enregistrée par le précédent, dans l'ordre du fichier.
test.describe.configure({ mode: 'serial' });

const revision = async (page: Page) =>
  (await (await page.request.get('/api/state')).json()).revision as number;
const validate = async (page: Page) => {
  await page.getByRole('button', { name: 'Voir le diff et valider' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect(dialog).toBeHidden();
};
// Variable CSS lue dans l'iframe de preview, brouillon compris.
const previewVar = (page: Page, name: string) =>
  page
    .frameLocator('iframe[title="Preview du design system"]')
    .locator('.ds')
    .first()
    .evaluate((el, n) => el.style.getPropertyValue(n), name);

test.beforeEach(async ({ page }) => {
  // Pop-in d'accueil déjà passée : elle a son propre test (« onboarding »).
  await page.addInitScript(() => sessionStorage.setItem('ds-onboarding', '1'));
  await page.goto('/#/p/marmotte');
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  // Au lancement, toutes les sections de la planche sont repliées.
  await expect(page.locator('.fold[aria-expanded="true"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Tout déplier' }).click();
});

test('accueil : liste des projets, création d’un projet vierge à côté de Marmotte', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Marmotte r\d+/ })).toBeVisible();
  await page.getByRole('button', { name: /Nouveau projet/ }).click();
  const form = page.getByRole('form', { name: 'Nouveau projet' });
  await form.getByLabel('Nom').fill('Atelier céramique');
  await form.getByLabel('Doctrine du projet').fill('Artisanal, calme, tons terre.');
  await form.getByLabel('Fichier Figma cible (facultatif)').fill('pas un lien');
  await form.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(form.getByRole('alert')).toContainText('Lien Figma attendu');
  await form.getByLabel('Fichier Figma cible (facultatif)').fill('');
  await form.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(page).toHaveURL(/#\/p\/atelier-ceramique$/);
  await expect(page.locator('.bar .project')).toHaveText('Atelier céramique');
  await expect(page.locator('.bar .rev')).toHaveText('r0');
  const picker = page.getByRole('combobox', { name: 'Projet' });
  await expect(picker.locator('option', { hasText: 'Marmotte' })).toHaveCount(1);
  // Projets indépendants : Marmotte n'a pas bougé.
  const other = await page.request.get('/api/state', { headers: { 'X-DS-Project': 'atelier-ceramique' } });
  expect((await other.json()).set.components).toBeUndefined();
  await picker.selectOption('marmotte');
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
});

test('assistant : ouvert par la mascotte, désactivé proprement sans compte, mascotte rendue à la fermeture', async ({ page }) => {
  await page.getByRole('button', { name: 'Ouvrir Lenny' }).click();
  await expect(page.getByRole('button', { name: 'Ouvrir Lenny' })).toHaveCount(0); // une seule scène 3D
  const panel = page.getByRole('complementary', { name: 'Lenny, l’assistant' });
  await expect(panel).toContainText('Se connecter à votre compte DS-Studio');
  await expect(panel.getByLabel('Message à Lenny')).toBeDisabled();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  await panel.getByRole('button', { name: 'Fermer Lenny' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ouvrir Lenny' })).toBeVisible();
});

test('réglages : version, dossier et services affichés, aucune valeur de secret, actions réservées à l’app', async ({ page }) => {
  // Depuis le projet, puis retour : la page est la même que depuis l'accueil.
  await page.getByRole('button', { name: 'Réglages' }).click();
  await expect(page).toHaveURL(/#\/reglages$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Réglages');
  const settings = await (await page.request.get('/api/settings')).json();
  expect(settings.desktop).toBe(false);
  expect(settings.app.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(settings.projects).toMatch(/projects$/);
  expect(settings.update).toBeNull();
  expect(settings.services).toEqual({ assistant: false, github: false, relay: expect.any(Boolean), plugin: true });
  // Jamais une clé ni un jeton dans la réponse, quel que soit le `.env` de la machine.
  expect(JSON.stringify(settings)).not.toMatch(/sk-|ghp_|OPENROUTER|GITHUB_TOKEN/);
  await expect(page.getByText(`Version ${settings.app.version}`)).toBeVisible();
  await expect(page.getByText('Mises à jour gérées hors de l’app')).toBeVisible();
  // Services et dossier : repliés dans « Avancé » (cadrage navigation du 2026-11-14).
  await expect(page.getByText('Indisponible')).toBeHidden();
  await page.locator('summary', { hasText: 'Avancé' }).click();
  await expect(page.getByText('Indisponible')).toBeVisible();
  // Sans compte : un résumé qui mène à la page Compte, plus de formulaire ici.
  await expect(page.getByRole('link', { name: /Pas connecté/ })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Compte DS-Studio' })).toHaveCount(0);
  expect((await (await page.request.get('/api/account')).json()).status).toBe('none');
  await page.screenshot({ path: 'test-results/reglages-sans-compte.png', fullPage: true });
  // Hors de l'app Electron : pas de bouton d'action, et la route refuse proprement.
  await expect(page.getByRole('button', { name: 'Changer de dossier…' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rechercher une mise à jour' })).toHaveCount(0);
  const csrf = (await (await page.request.get('/api/bootstrap')).json()).csrf as string;
  const refused = await page.request.post('/api/desktop', {
    headers: { 'X-DS-Studio': csrf, 'Content-Type': 'application/json' },
    data: { action: 'check-update' },
  });
  expect(refused.status()).toBe(409);
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  // Compte (avatar) : le formulaire de connexion, sur sa propre page.
  await page.getByRole('button', { name: /^Compte,/ }).click();
  await expect(page).toHaveURL(/#\/compte$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compte');
  await expect(page.getByRole('form', { name: 'Compte DS-Studio' })).toBeVisible();
  await page.screenshot({ path: 'test-results/compte-sans-compte.png', fullPage: true });
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  await page.goto('/');
  await page.getByRole('button', { name: 'Réglages' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Réglages');
});

test('langue : Réglages en anglais par le sélecteur, gardée au rechargement, retour au français', async ({ page }) => {
  // Serveur partagé par tous les tests : le français revient même si une étape échoue.
  const backToFrench = async () => {
    const csrf = (await (await page.request.get('/api/bootstrap')).json()).csrf as string;
    await page.request.post('/api/lang', { headers: { 'X-DS-Studio': csrf, 'Content-Type': 'application/json' }, data: { lang: 'fr' } });
  };
  try {
    await page.getByRole('button', { name: 'Réglages' }).click();
    await page.getByRole('combobox', { name: 'Langue' }).selectOption('en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect((await (await page.request.get('/api/lang')).json()).lang).toBe('en');
    await page.locator('summary', { hasText: 'Advanced' }).click();
    await expect(page.getByText('Updates are handled outside the app')).toBeVisible();
    await expectNoFrench(page.locator('.settings'));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await page.goto('/#/compte');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account');
    await expect(page.getByRole('form', { name: 'DS-Studio account' })).toBeVisible();
    await expectNoFrench(page.locator('.settings'));
    await page.screenshot({ path: 'test-results/account-en.png', fullPage: true });
    await page.goto('/#/reglages');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Réglages');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  } finally {
    await backToFrench();
  }
});

test('compte : connexion sur la page Compte, Pro (offert) et usage affichés, assistant actif par le relais, déconnexion', async ({ page }) => {
  // Faux serveur DS-Studio de scripts/e2e-server.mjs (tests/e2e/fake-api.ts) : jamais le vrai.
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const form = page.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('associe@example.com');
  await form.getByLabel('Mot de passe').fill('mauvais');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  await expect(form.getByRole('alert')).toContainText('incorrect');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  const account = page.getByRole('region', { name: 'Compte' });
  await expect(account).toContainText('associe@example.com');
  await expect(account).toContainText('Pro (offert)');
  await expect(account).toContainText('Valide jusqu’au');
  await expect(account).toContainText('0,12 $ sur 2,00 $');
  await expect(account).toContainText('jamais débité');
  // Badge Pro sur l'icône du compte, dans la barre (au retour au projet, plus bas).
  expect((await (await page.request.get('/api/settings')).json()).services.assistant).toBe(true);
  // Le navigateur ne voit jamais le jeton de session, seulement l'état.
  const status = await (await page.request.get('/api/account')).json();
  expect(status.status).toBe('connected');
  expect(status.tier).toBe('pro');
  expect(JSON.stringify(status)).not.toMatch(/jeton-e2e/);
  await page.screenshot({ path: 'test-results/reglages-compte.png', fullPage: true });
  // L'assistant répond, par le relais du serveur, avec le compte connecté.
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  await expect(page.getByRole('button', { name: 'Compte, associe@example.com, Pro' })).toBeVisible();
  await page.getByRole('button', { name: 'Ouvrir Lenny' }).click();
  const panel = page.getByRole('complementary', { name: 'Lenny, l’assistant' });
  await expect(panel.getByLabel('Message à Lenny')).toBeEnabled();
  await panel.getByLabel('Message à Lenny').fill('Bonjour');
  await panel.getByRole('button', { name: 'Envoyer' }).click();
  await expect(panel).toContainText('Réponse simulée 1 (assistant)');
  // Fil de bulles (recette du 2026-11-05) : des réponses longues ne s'empilent
  // plus en haut du fil, et le bas de la dernière se lit en défilant.
  await panel.getByLabel('Message à Lenny').fill('Deuxième question');
  await panel.getByRole('button', { name: 'Envoyer' }).click();
  await expect(panel).toContainText('Réponse simulée 2 (assistant)');
  const log = panel.locator('.assistant-log');
  const boxes = await log.locator('.bubble').evaluateAll((els: HTMLElement[]) =>
    els.map((el) => ({ position: getComputedStyle(el).position, top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight })),
  );
  expect(boxes).toHaveLength(4);
  for (const [i, b] of boxes.entries()) {
    expect(b.position).toBe('static');
    if (i > 0) expect(b.top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  }
  await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(panel.getByText('Détail 25 de la réponse.').last()).toBeInViewport();
  await panel.screenshot({ path: 'test-results/assistant-fil.png' });
  await panel.getByRole('button', { name: 'Effacer' }).click();
  await panel.getByRole('button', { name: 'Fermer Lenny' }).click();
  // Déconnexion : le formulaire revient, l'assistant se grise de nouveau.
  await page.getByRole('button', { name: /^Compte,/ }).click();
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(form).toBeVisible();
  expect((await (await page.request.get('/api/account')).json()).status).toBe('none');
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
});

// Connexion par le site (cadrage OAuth du 2026-11-16) : code affiché dans
// l'app, page du site ouverte dans le navigateur, session récupérée seule.
test('compte : « Continuer avec Google ou GitHub », code affiché, page ouverte, connecté sans mot de passe', async ({ page }) => {
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const browser = page.getByRole('group', { name: 'Connexion par le navigateur' });
  const opened = page.waitForEvent('popup');
  await browser.getByRole('button', { name: 'Continuer avec Google ou GitHub' }).click();
  await expect(browser.getByLabel('Code de connexion')).toHaveText('BCDF-GHJK');
  await expect(browser.getByRole('link', { name: 'Rouvrir la page' })).toHaveAttribute('href', /app-link\/page\?code=BCDF-GHJK$/);
  const tab = await opened;
  await expect(tab.getByText('app connectée (simulé)')).toBeVisible();
  await tab.close();
  const account = page.getByRole('region', { name: 'Compte' });
  await expect(account).toContainText('libre@example.com');
  const status = await (await page.request.get('/api/account')).json();
  expect(status.status).toBe('connected');
  expect(status.link).toBeNull();
  expect(JSON.stringify(status)).not.toMatch(/jeton-e2e|appareil-e2e/);
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('form', { name: 'Compte DS-Studio' })).toBeVisible();
  await expect(browser.getByRole('button', { name: 'Continuer avec Google ou GitHub' })).toBeVisible();
  await page.getByRole('button', { name: '← Retour' }).click();
});

test('github : réservé à Pro, connexion par code contre le faux GitHub, dépôts listés, jetons jamais dans la page', async ({ page }) => {
  // Sondage réel du serveur local au rythme du faux GitHub (1 s), relu par la page toutes les 3 s.
  test.setTimeout(45_000);
  await page.getByRole('button', { name: 'Réglages' }).click();
  const github = page.getByRole('region', { name: 'GitHub' });
  await expect(github).toContainText('Réservé à DS-Studio Pro');
  await expect(github.getByRole('button', { name: 'Connecter GitHub' })).toBeDisabled();

  // Résumé du compte de Réglages → page Compte → retour à Réglages.
  await page.getByRole('link', { name: /Pas connecté/ }).click();
  const form = page.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('associe@example.com');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('region', { name: 'Compte' })).toContainText('Pro (offert)');
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page).toHaveURL(/#\/reglages$/);
  await expect(github).not.toContainText('Réservé à DS-Studio Pro');

  // github.com/login/device s'ouvre dans un autre onglet (faux GitHub), le code s'affiche ici.
  const popup = page.waitForEvent('popup');
  await github.getByRole('button', { name: 'Connecter GitHub' }).click();
  await expect(github.getByLabel('Code GitHub')).toHaveText('E2E0-CODE');
  await (await popup).close();
  // Le serveur local sonde GitHub (attente, puis approuvé) ; la page relit l'état.
  await expect(github).toContainText('dev-e2e', { timeout: 15_000 });
  await github.getByRole('button', { name: 'Voir mes dépôts' }).click();
  await expect(github.getByRole('list', { name: 'Dépôts accessibles' })).toContainText('dev-e2e/site-vitrine (privé)');
  const status = await (await page.request.get('/api/github')).json();
  expect(status.status).toBe('connected');
  expect(JSON.stringify(status)).not.toMatch(/ghu_|ghr_/);
  await page.screenshot({ path: 'test-results/reglages-github.png', fullPage: true });

  await github.getByRole('button', { name: 'Déconnecter GitHub' }).click();
  await expect(github.getByRole('button', { name: 'Connecter GitHub' })).toBeEnabled();
  await page.getByRole('link', { name: /associe@example\.com/ }).click();
  await page.getByRole('region', { name: 'Compte' }).getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(form).toBeVisible();
});

test('onboarding : pop-in au premier lancement, compte, GitHub, Figma, passable et rouvrable', async ({ context }) => {
  // Nouvel onglet sans le drapeau « pop-in passée » du beforeEach ; état final
  // des motions (mouvement réduit) pour des captures stables.
  test.setTimeout(45_000);
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => sessionStorage.removeItem('ds-onboarding'));
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'Compte DS-Studio' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Étape \d sur 3/ })).toHaveCount(3);
  await page.screenshot({ path: 'test-results/onboarding-compte.png' });
  // Étapes consultables sans compte : GitHub demande d'abord le compte.
  await dialog.getByRole('button', { name: 'Suivant' }).click();
  await expect(page.getByRole('dialog', { name: 'Dépôt GitHub' })).toContainText('Connecter d’abord le compte');
  await page.getByRole('button', { name: 'Retour' }).click();
  const form = dialog.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('associe@example.com');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  await expect(dialog.getByRole('status')).toContainText('associe@example.com');
  await dialog.getByRole('button', { name: 'Étape 2 sur 3 : GitHub' }).click();
  const gh = page.getByRole('dialog', { name: 'Dépôt GitHub' });
  const popup = page.waitForEvent('popup');
  await gh.getByRole('button', { name: 'Continuer avec GitHub' }).click();
  await expect(gh.getByLabel('Code GitHub')).toHaveText('E2E0-CODE');
  await (await popup).close();
  await expect(gh).toContainText('Connecté en tant que dev-e2e', { timeout: 15_000 });
  await expect(gh.getByLabel('Dépôt à ouvrir')).toHaveValue('dev-e2e/site-vitrine');
  await expect(gh.getByRole('button', { name: 'Créer le projet depuis ce dépôt' })).toBeEnabled();
  await page.screenshot({ path: 'test-results/onboarding-github.png' });
  await gh.getByRole('button', { name: 'Suivant' }).click();
  const figma = page.getByRole('dialog', { name: /Le plugin Figma/ });
  await expect(figma).toContainText('Bientôt disponible');
  await expect(figma.locator('code.pair')).not.toBeEmpty();
  await page.screenshot({ path: 'test-results/onboarding-figma.png' });
  await figma.getByRole('button', { name: 'C’est parti' }).click();
  await expect(figma).toBeHidden();
  // Accueil : bouton GitHub et confirmation de connexion ; plus de pop-in au rechargement.
  await expect(page.getByRole('button', { name: 'Nouveau projet depuis un dépôt' })).toBeVisible();
  await expect(page.getByText('Connecté en tant que')).toContainText('dev-e2e');
  await page.screenshot({ path: 'test-results/accueil-github.png' });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'DS-Studio', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Rouvrable depuis la page Compte, fermée par Échap.
  await page.getByRole('button', { name: /^Compte,/ }).click();
  await page.getByRole('link', { name: 'Revoir la présentation' }).click();
  await expect(page.getByRole('dialog', { name: 'Compte DS-Studio' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).not.toHaveURL(/bienvenue/);
  // Nettoyage pour les tests suivants : GitHub puis compte déconnectés.
  await page.getByRole('button', { name: 'Réglages' }).click();
  await page.getByRole('region', { name: 'GitHub' }).getByRole('button', { name: 'Déconnecter GitHub' }).click();
  await page.getByRole('link', { name: /associe@example\.com/ }).click();
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('form', { name: 'Compte DS-Studio' })).toBeVisible();
  await page.close();
});

test('facturation : compte gratuit, génération offerte puis 402, recharge, Pro, portail (faux Stripe, URL dans un nouvel onglet)', async ({ page }) => {
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const form = page.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('libre@example.com');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  const account = page.getByRole('region', { name: 'Compte' });
  await expect(account).toContainText('Gratuit');
  await expect(account).toContainText('0,01 € : une génération offerte');
  await expect(account.getByRole('button', { name: 'Recharger 5 €' })).toBeVisible();
  await expect(account.getByRole('button', { name: 'Recharger 20 €' })).toBeVisible();
  await expect(account.getByRole('button', { name: /Passer Pro/ })).toBeVisible();
  await expect(account.getByRole('button', { name: 'Gérer mon abonnement' })).toHaveCount(0);
  await expect(account).not.toContainText('jamais débité');
  await page.screenshot({ path: 'test-results/reglages-facturation-gratuit.png', fullPage: true });
  // Une génération offerte, puis 402 qui renvoie vers la page Compte.
  await page.getByRole('button', { name: '← Retour' }).click();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  await page.getByRole('button', { name: 'Ouvrir Lenny' }).click();
  const panel = page.getByRole('complementary', { name: 'Lenny, l’assistant' });
  await panel.getByLabel('Message à Lenny').fill('Bonjour');
  await panel.getByRole('button', { name: 'Envoyer' }).click();
  await expect(panel).toContainText('Réponse simulée 1 (assistant)');
  await panel.getByLabel('Message à Lenny').fill('Encore');
  await panel.getByRole('button', { name: 'Envoyer' }).click();
  await expect(panel.getByRole('alert')).toContainText('page Compte de l’app');
  await panel.getByRole('button', { name: 'Effacer' }).click();
  await panel.getByRole('button', { name: 'Fermer Lenny' }).click();
  // Recharge : la page de paiement s'ouvre dans un nouvel onglet ; le solde se met à jour tout seul (webhook simulé, relecture auto).
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const [topup] = await Promise.all([page.waitForEvent('popup'), account.getByRole('button', { name: 'Recharger 5 €' }).click()]);
  expect(topup.url()).toContain('/v1/billing/done?s=ok');
  await topup.close();
  await expect(account.getByRole('status')).toContainText('Paiement reçu : crédits 5,00 €.', { timeout: 15_000 });
  await expect(account).toContainText('5,00 €');
  await expect(account).not.toContainText('génération offerte');
  // Pro : palier et inclus affichés après Actualiser, bouton remplacé par le portail.
  const [pro] = await Promise.all([page.waitForEvent('popup'), account.getByRole('button', { name: /Passer Pro/ }).click()]);
  await pro.close();
  await account.getByRole('button', { name: 'Actualiser' }).click();
  await expect(account).toContainText('Pro jusqu’au');
  await expect(account).toContainText('renouvelé automatiquement');
  await expect(account).toContainText('3,00 € encore inclus ce mois (≈ 75 générations du Mur)');
  await expect(account.getByRole('button', { name: /Passer Pro/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/reglages-facturation-pro.png', fullPage: true });
  // Portail : résiliation programmée, affichée après Actualiser.
  const [portal] = await Promise.all([page.waitForEvent('popup'), account.getByRole('button', { name: 'Gérer mon abonnement' }).click()]);
  expect(portal.url()).toContain('s=portal');
  await portal.close();
  await account.getByRole('button', { name: 'Actualiser' }).click();
  await expect(account).toContainText('résiliation programmée');
  const status = await (await page.request.get('/api/account')).json();
  expect(status.plan).toBe('pro');
  expect(status.tier).toBe('pro');
  expect(JSON.stringify(status)).not.toMatch(/jeton-e2e|cus_/);
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(form).toBeVisible();
});

test('mur des DA : image déposée, réduite, retirée ; génération bloquée sans compte', async ({ page }) => {
  await page.getByRole('navigation').getByRole('button', { name: 'Mur des DA' }).click();
  await expect(page.getByRole('heading', { name: 'Mur des DA' })).toBeVisible();
  // PNG 2×2 rouge, assez pour createImageBitmap.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.locator('.inspiration-add input[type=file]').setInputFiles({ name: 'mood.png', mimeType: 'image/png', buffer: png });
  const card = page.locator('.inspiration');
  await expect(card).toHaveCount(1);
  await expect(card.locator('img')).toHaveJSProperty('complete', true);
  await expect(page.getByRole('button', { name: /^Proposer \d DA$/ })).toBeDisabled();
  await card.getByRole('button', { name: 'Retirer mood.png' }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Retour à la planche' }).click();
  await expect(page.getByRole('heading', { name: 'Couleurs · Primitives' })).toBeVisible();
});

// Recette du 2026-11-17 : après « Retirer », la réponse remplaçait l'état du Mur
// sans enabled ni reason, et « Proposer » se grisait compte connecté.
test('mur des DA : compte connecté, « Proposer » reste actif après un retrait', async ({ page }) => {
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const form = page.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('associe@example.com');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('region', { name: 'Compte' })).toContainText('associe@example.com');
  await page.goto('/#/p/marmotte');
  await page.getByRole('navigation').getByRole('button', { name: 'Mur des DA' }).click();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
    'base64',
  );
  const add = page.locator('.inspiration-add input[type=file]');
  await add.setInputFiles({ name: 'un.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.inspiration')).toHaveCount(1);
  await add.setInputFiles({ name: 'deux.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.inspiration')).toHaveCount(2);
  const propose = page.getByRole('button', { name: /^Proposer \d DA$/ });
  await expect(propose).toBeEnabled();
  await page.getByRole('button', { name: 'Retirer un.png' }).click();
  await expect(page.locator('.inspiration')).toHaveCount(1);
  await expect(propose).toBeEnabled();
  await page.getByRole('button', { name: 'Retirer deux.png' }).click();
  await expect(page.locator('.inspiration')).toHaveCount(0);
  await page.getByRole('button', { name: /^Compte,/ }).click();
  await page.getByRole('region', { name: 'Compte' }).getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(form).toBeVisible();
});

// Brouillon en sessionStorage, perdu à la fermeture : la page demande avant de
// partir (Romain, 2026-11-18 ; dialogue natif côté Electron).
test('brouillon : alerte avant de quitter la page, aucune sans brouillon', async ({ page }) => {
  const seen: string[] = [];
  page.on('dialog', (d) => {
    seen.push(d.type());
    void d.accept();
  });
  await page.reload();
  await expect(page.locator('.bar .project')).toHaveText('Marmotte');
  expect(seen).toEqual([]);
  // Sections dépliées par le beforeEach : état gardé pour la session.
  const sm = page.getByLabel('space/sm', { exact: true });
  await sm.click();
  await sm.fill('15');
  await expect(page.getByRole('button', { name: '1 écart(s) · Corrections' })).toBeVisible();
  await page.reload();
  expect(seen).toEqual(['beforeunload']);
  // Accepté : la page part ; le brouillon de la session reste lisible.
  await expect(page.getByLabel('space/sm', { exact: true })).toHaveValue('15');
});

test('boucle : écart signalé, correction essayée, diff validé, preview à jour', async ({ page }) => {
  const sm = page.getByLabel('space/sm', { exact: true });
  await sm.fill('15');
  await expect(page.getByRole('button', { name: '1 écart(s) · Corrections' })).toBeVisible();
  const mascot = page.locator('.mascot-dock');
  await expect(mascot.locator('.mascot-badge')).toHaveText('1');
  await expect(mascot.getByRole('status')).toHaveText('1 écart(s) : regarde « Corrections ».');
  await expect.poll(() => previewVar(page, '--space-sm')).toBe('15px');
  // Onglet dédié (2026-11-26) : les corrections ne sont plus sous la preview.
  await page.getByRole('navigation', { name: 'Étapes du projet' }).getByRole('button', { name: 'Corrections', exact: true }).click();
  await page.getByRole('button', { name: 'Essayer 16 px' }).click();
  await expect(page.getByRole('button', { name: /écart\(s\) · Corrections/ })).toHaveCount(0);
  await expect(mascot.getByRole('status')).toHaveText('Plus aucun écart !');
  await expect(mascot.locator('.mascot-badge')).toHaveCount(0);
  await validate(page);
  await expect(page.getByText(/Révision 1 enregistrée/)).toBeVisible();
  await expect(mascot.getByRole('status')).toHaveText('Enregistré, bien joué !');
  await page.reload();
  await expect(page.getByLabel('space/sm', { exact: true })).toHaveValue('16');
  await expect.poll(() => previewVar(page, '--space-sm')).toBe('16px');
});

test('écarts : le compteur du haut ouvre l’onglet Corrections, « Tout corriger » met tout en brouillon', async ({ page }) => {
  await page.getByLabel('space/sm', { exact: true }).fill('15');
  await page.getByLabel('space/md', { exact: true }).fill('23');
  const steps = page.getByRole('navigation', { name: 'Étapes du projet' });
  await expect(steps.getByRole('listitem')).toHaveText([/Mur des DA/, /Design system/, /Corrections\s*2/, /Versions/]);
  await page.getByRole('button', { name: '2 écart(s) · Corrections' }).click();
  await expect(steps.getByRole('button', { name: 'Corrections', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.corrections-total strong')).toHaveText('2');
  const checked = page.getByRole('list', { name: 'Règles vérifiées' }).getByRole('listitem');
  await expect(checked).toHaveCount(4);
  await expect(checked.first()).toContainText('2 écart(s)');
  await expect(page.locator('.corrections-group h3')).toHaveText('Espacements en multiples de 4');
  await page.getByRole('button', { name: 'Tout corriger (2)' }).click();
  await expect(page.getByRole('button', { name: /écart\(s\) · Corrections/ })).toHaveCount(0);
  await expect(page.locator('.corrections-total strong')).toHaveText('0');
  await expect(page.getByText('Aucun écart sur 4 règles.')).toBeVisible();
  await expect(checked.filter({ hasText: 'conforme' })).toHaveCount(4);
  await page.getByRole('navigation', { name: 'Étapes du projet' }).getByRole('button', { name: 'Design system', exact: true }).click();
  await expect(page.getByLabel('space/sm', { exact: true })).toHaveValue('16');
  await expect(page.getByLabel('space/md', { exact: true })).toHaveValue('24');
  await expect(page.getByText(/2 correction\(s\) mises en brouillon/)).toBeVisible();
});

test('ajout et retrait de tokens, retrait refusé tant qu’un alias y renvoie', async ({ page }) => {
  await page.getByRole('button', { name: '+ Ajouter un token' }).first().click();
  const name = page.getByLabel('Nom du nouveau token');
  await name.fill('color/neutral/500');
  await expect(page.getByText('existe déjà')).toBeVisible();
  await name.fill('color/accent/500');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByLabel('color/accent/500', { exact: true }).fill('#FF5500');
  await page.getByLabel('bg/brand light', { exact: true }).selectOption('{color/accent/500}');
  await page.getByRole('button', { name: 'Retirer color/accent/500' }).click();
  await expect(page.getByText(/utilisé par bg\/brand/)).toBeVisible();
  await page.getByRole('button', { name: 'Retirer space/4xl' }).click();
  await page.getByRole('button', { name: 'Voir le diff et valider' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('ajouté', { exact: true })).toBeVisible();
  await expect(dialog.getByText('retiré', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^Tokens : 1 ajouté\(s\), 1 modifié\(s\), 1 retiré\(s\)$/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => previewVar(page, '--bg-brand')).toBe('#FF5500');
  await expect(page.getByRole('button', { name: 'Retirer space/4xl' })).toHaveCount(0);
});

test('abandon du brouillon sans écriture, puis annulation depuis l’historique', async ({ page }) => {
  const before = await revision(page);
  await page.getByLabel('space/md', { exact: true }).fill('20');
  await page.getByRole('button', { name: 'Abandonner' }).click();
  await expect(page.getByLabel('space/md', { exact: true })).not.toHaveValue('20');
  expect(await revision(page)).toBe(before);
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('tab', { name: 'Historique' }).click();
  // Révisions repliées dans leur version : on les déplie toutes.
  const history = page.getByRole('region', { name: 'Historique' });
  await history.locator('details').evaluateAll((list) => list.forEach((d) => ((d as HTMLDetailsElement).open = true)));
  await history.getByRole('button', { name: 'Annuler cette révision' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('code').filter({ hasText: 'color/accent/500' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await page.getByRole('button', { name: 'Design system', exact: true }).click();
  await expect(page.getByLabel('space/4xl', { exact: true })).toBeVisible();
  expect(await revision(page)).toBe(before + 1);
});

test('fiches : création au nom corrigé, modification et retrait par diff', async ({ page }) => {
  await page.getByRole('button', { name: '+ Ajouter un composant' }).click();
  const form = page.getByRole('form', { name: 'Nouveau composant' });
  await form.getByLabel('Nom (anglais, PascalCase)').fill('card projet');
  await form.getByRole('button', { name: 'Utiliser CardProject' }).click();
  await form.getByLabel('À quoi il sert').fill('Présente un projet du portfolio.');
  await form.getByRole('button', { name: 'Ajouter en brouillon' }).click();
  await page.getByRole('button', { name: 'Modifier Card', exact: true }).click();
  const edit = page.getByRole('form', { name: 'Modifier Card' });
  await edit.getByLabel('Quand l’éviter').fill('Jamais de carte dans une carte.');
  await edit.getByRole('button', { name: 'Mettre à jour en brouillon' }).click();
  await page.getByRole('button', { name: 'Retirer Input', exact: true }).click();
  await page.getByRole('button', { name: 'Voir le diff et valider' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('3 changement(s)')).toBeVisible();
  await expect(dialog.getByText('Jamais de carte dans une carte.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  const names = page.locator('.fiches .fiche h3');
  await expect(names).toHaveText(['Button', 'Card', 'CardProject']);
});

test('acceptation : bloquée par un brouillon, puis version figée', async ({ page }) => {
  const accept = page.getByRole('button', { name: 'Accepter cette version' });
  await page.getByLabel('space/md', { exact: true }).fill('20');
  await expect(accept).toBeDisabled();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  await accept.click();
  // Avant d'accepter : ce qui change depuis la dernière version, et l'effet côté Figma.
  const review = page.getByRole('dialog');
  await expect(review.getByRole('heading', { name: /^Accepter r\d+ · (comparée à v\d+|première version)$/ })).toBeVisible();
  await expect(review.getByText(/Le transfert appliquera|Aucune cible Figma/)).toBeVisible();
  await review.getByRole('button', { name: /^Accepter v\d+$/ }).click();
  await expect(page.getByText(/Version v\d+ acceptée \(empreinte/)).toBeVisible();
  // Historique : ce qui a changé en clair, détail au clic ; la version
  // actuelle ne se « revient » pas.
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('tab', { name: 'Historique' }).click();
  const history = page.getByRole('region', { name: 'Historique' });
  const latest = history.locator('.hist__item').filter({ hasText: 'version actuelle' });
  await expect(latest.locator('.hist__summary--link')).toHaveText(/(\d+ \S+(, )?)+ depuis (v\d+|le départ)|Aucun changement/);
  await latest.locator('.hist__summary--link').click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: /^v\d+ (comparée à v\d+|· première version)$/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click();
  await expect(latest.getByRole('button', { name: 'Revenir à cette version' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^v\d+ acceptée$/ })).toBeDisabled();
  // Revenir à cette version : une modification enregistrée après, puis le
  // retour prépare un diff qui la défait ; rien n'est écrit avant validation.
  const v = Number(/v(\d+)/.exec((await latest.locator('.hist__head strong').textContent())!)![1]);
  await page.getByRole('button', { name: 'Design system', exact: true }).click();
  const radius = page.getByLabel('radius/md', { exact: true });
  const old = await radius.inputValue();
  await radius.fill(String(Number(old) + 2));
  await page.getByRole('button', { name: 'Voir le diff et valider' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect.poll(() => revision(page)).toBe(v + 1);
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('tab', { name: 'Historique' }).click();
  const item = history.locator('.hist__item').filter({ has: page.locator('.hist__head strong', { hasText: new RegExp(`^v${v}$`) }) });
  await item.getByRole('button', { name: 'Revenir à cette version' }).click();
  const restore = page.getByRole('dialog');
  await expect(restore.getByRole('code').filter({ hasText: 'radius/md' })).toBeVisible();
  expect(await revision(page)).toBe(v + 1);
  await restore.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect.poll(() => revision(page)).toBe(v + 2);
  await page.getByRole('button', { name: 'Design system', exact: true }).click();
  await expect(page.getByLabel('radius/md', { exact: true })).toHaveValue(old);
});

test('plugin Figma : code affiché, version calculée, fiches reçues relues par diff', async ({ page }) => {
  await page.getByRole('button', { name: 'Figma', exact: true }).click();
  const code = (await page.locator('.figma-dialog .pair').textContent()) ?? '';
  expect(code).toMatch(/^[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}$/);
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click();
  // Requêtes telles que le plugin les envoie depuis Figma (origine `null`).
  const headers = { Origin: 'null', 'X-DS-Plugin-Contract': String(PLUGIN_CONTRACT), 'X-DS-Plugin': code };
  const payload = await (await page.request.get('/api/plugin/payload?project=marmotte', { headers })).json();
  expect(payload.collections.map((c: { name: string }) => c.name)).toEqual(['Primitives', 'Tokens', 'Typography']);
  const sent = await page.request.post('/api/plugin/components?project=marmotte', {
    headers,
    data: { source: 'Figma test', components: [{ name: 'badge statut', props: { Variant: ['Info', 'Alerte'] }, variables: ['bg/brand'] }] },
  });
  expect((await sent.json()).count).toBe(1);
  await page.reload();
  await page.getByRole('button', { name: 'Fiches reçues de Figma (1)' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Fiches : 1 ajouté(s)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: /Fiches reçues de Figma/ })).toHaveCount(0);
  await expect(page.locator('.fiches .fiche h3', { hasText: 'BadgeStatus' })).toBeVisible();
});

test('nomenclature et mobile 375 px sans défilement horizontal', async ({ page }) => {
  await page.getByLabel('Noms à vérifier, un par ligne').fill('card projet\nButton');
  await expect(page.getByText('1 nom(s) à revoir sur 2.')).toBeVisible();
  await expect(page.getByText('→ CardProject')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('générateur de gamme : couleur gardée à son palier, paliers manquants ajoutés, validés par diff', async ({ page }) => {
  const before = await revision(page);
  await page.getByRole('button', { name: 'Générer la gamme color/brand' }).click();
  const gen = page.getByRole('group', { name: 'Générer la gamme color/brand' });
  await gen.getByLabel('Couleur de base en hexadécimal').fill('#2F6BFF');
  await gen.getByLabel('Palier de la couleur de base').selectOption('600');
  await gen.getByText('Compléter de 50 à 900').click();
  await expect(gen.locator('li')).toHaveCount(10);
  await expect(gen.locator('li.is-anchor')).toContainText('#2F6BFF');
  await gen.getByRole('button', { name: 'Mettre en brouillon' }).click();
  await expect(gen).toBeHidden();
  expect(await revision(page)).toBe(before); // brouillon seulement
  await page.getByRole('button', { name: 'Voir le diff et valider' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Tokens : 6 ajouté\(s\), 4 modifié\(s\)/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Valider et enregistrer' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => previewVar(page, '--color-brand-600')).toBe('#2F6BFF');
});

test('comparaison côte à côte : brouillon face à l’état enregistré, rien d’écrit', async ({ page }) => {
  const before = await revision(page);
  await page.getByLabel('space/md', { exact: true }).fill('28');
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('tab', { name: 'Comparer' }).click();
  const view = page.getByRole('region', { name: 'Comparaison côte à côte' });
  // Gros libellés Avant / Après ; Après = les modifications en cours.
  await expect(view.locator('.compare__tag')).toHaveText(['Avant', 'Après']);
  await expect(view.locator('iframe[title="Droite : Modifications en cours"]')).toHaveCount(1);
  // Chaque cadre reçoit son propre jeu.
  const spaceIn = (side: string) =>
    view
      .frameLocator(`iframe[title^="${side} :"]`)
      .locator('.ds')
      .first()
      .evaluate((el) => el.style.getPropertyValue('--space-md'));
  await expect.poll(() => spaceIn('Droite')).toBe('28px');
  await expect.poll(() => spaceIn('Gauche')).not.toBe('28px');
  // Écran d'exemple : les deux cadres passent au tableau de bord, chacun avec son jeu.
  await view.getByLabel('Contenu comparé').selectOption('dashboard');
  await expect(view.frameLocator('iframe[title^="Droite :"]').getByRole('heading', { name: 'Bonjour Camille' })).toBeVisible();
  await expect.poll(() => spaceIn('Droite')).toBe('28px');
  await page.getByRole('button', { name: 'Design system', exact: true }).click();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  expect(await revision(page)).toBe(before);
});

test('écrans d’exemple : la preview passe d’un écran à l’autre, brouillon appliqué', async ({ page }) => {
  const picker = page.getByLabel('Écran de la preview');
  await expect(picker.locator('option')).toHaveText(['Composants', 'Tableau de bord', 'Formulaire', 'Article']);
  await page.getByLabel('space/md', { exact: true }).fill('20');
  const frame = page.frameLocator('iframe[title="Preview du design system"]');
  for (const [screen, heading] of [
    ['dashboard', 'Bonjour Camille'],
    ['form', 'Votre espace'],
    ['article', 'Construire un design system qui dure'],
  ]) {
    await picker.selectOption(screen);
    await expect(frame.getByRole('heading', { name: heading })).toBeVisible();
    await expect.poll(() => previewVar(page, '--space-md')).toBe('20px');
  }
  await picker.selectOption('ds');
  await expect(frame.getByRole('heading', { name: 'Les tokens en situation.' })).toBeVisible();
  await page.getByRole('button', { name: 'Abandonner' }).click();
});

test('écrans d’exemple : projet aux noms de son dépôt, signalé au lieu d’un aperçu muet', async ({ page }) => {
  // Jeu servi par le serveur remplacé dans la réponse seulement (rien d'écrit) :
  // les noms d'un dépôt tiers, aucun nom du gabarit.
  await page.route('**/api/state', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const state = await response.json();
    state.set.tokens = {
      'salmon-pink': { $type: 'color', $collection: 'tokens', $values: { light: '#FF8F9C' } },
      cultured: { $type: 'color', $collection: 'tokens', $values: { light: '#EDEDED' } },
    };
    await route.fulfill({ response, json: state });
  });
  await page.reload();
  const preview = page.getByRole('region', { name: 'Preview en direct' });
  await expect(preview.getByRole('note')).toContainText('lisent les noms du gabarit');
  await expect(preview.getByLabel('Écran de la preview')).toHaveValue('ds');
  await page.screenshot({ path: 'test-results/preview-noms-depot.png', fullPage: false });
  await page.unroute('**/api/state');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Preview en direct' }).getByRole('note')).toHaveCount(0);
});

test('export code : CSS, Tailwind et JSON de l’état enregistré, téléchargement', async ({ page }) => {
  await page.getByRole('button', { name: 'Plus d’actions' }).click();
  await page.getByRole('menuitem', { name: 'Exporter le code' }).click();
  const dialog = page.getByRole('dialog', { name: 'Exporter le code' });
  const code = dialog.getByRole('tabpanel');
  await expect(code).toContainText(':root {');
  await expect(code).toContainText('--bg-brand: var(--color-');
  await dialog.getByRole('tab', { name: 'Tailwind v4' }).click();
  await expect(code).toContainText('@theme inline {');
  await expect(code).toContainText('--color-bg-brand: var(--bg-brand);');
  await dialog.getByRole('tab', { name: 'JSON' }).click();
  await expect(code).toContainText('"modes"');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Télécharger' }).click();
  expect((await download).suggestedFilename()).toBe('marmotte.tokens.json');
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await expect(dialog).toBeHidden();
});

test('comparer : le curseur Avant remonte le DS révision par révision, sans rien écrire', async ({ page }) => {
  const before = await revision(page);
  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('tab', { name: 'Comparer' }).click();
  const view = page.getByRole('region', { name: 'Comparaison côte à côte' });
  const slider = view.getByLabel('Version avant');
  const spaceSm = () =>
    view
      .frameLocator('iframe[title^="Gauche :"]')
      .locator('.ds')
      .first()
      .evaluate((el) => el.style.getPropertyValue('--space-sm'));
  await slider.fill('1'); // r1 : correction de space/sm à 16 px (parcours « boucle »)
  await expect(slider).toHaveAttribute('aria-valuetext', /^[rv]1 · /);
  await expect.poll(spaceSm).toBe('16px');
  await slider.fill('0');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Départ du projet');
  await expect.poll(spaceSm).not.toBe('16px');
  await view.getByRole('button', { name: 'Rejouer l’historique' }).click();
  await expect(view.getByRole('button', { name: 'Mettre en pause' })).toBeVisible();
  await expect(slider).toHaveValue('1', { timeout: 3000 });
  await view.getByRole('button', { name: 'Mettre en pause' }).click();
  // Curseur au bout : les deux côtés sont identiques, et c'est dit.
  await slider.fill(String(before));
  await expect(view.getByRole('status')).toContainText('identiques');
  // Frise de la barre du haut : une marche pose le curseur sur sa version.
  const step = page.getByRole('button', { name: /^Comparer avec v\d+$/ }).first();
  const v = /v(\d+)/.exec((await step.getAttribute('aria-label'))!)![1];
  await step.click();
  await expect(slider).toHaveValue(v);
  expect(await revision(page)).toBe(before);
});

test('planche : sections repliables, gardées au rechargement, rouvertes par la sous-barre', async ({ page }) => {
  const type = page.getByRole('button', { name: 'Typographie', exact: true });
  await expect(type).toHaveAttribute('aria-expanded', 'true');
  await type.click();
  await expect(type).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#h-type-body')).toBeHidden();
  await page.reload();
  await expect(type).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('navigation', { name: 'Sections du design system' }).getByRole('button', { name: /Typographie/ }).click();
  await expect(type).toHaveAttribute('aria-expanded', 'true');
  // Repliée, une section garde ses brouillons en vue.
  await page.getByLabel('space/md', { exact: true }).fill('20');
  await page.getByRole('button', { name: 'Tout replier' }).click();
  await expect(page.locator('.fold-body:visible')).toHaveCount(0);
  await expect(page.locator('section', { has: page.locator('#h-scales') }).getByText('1 en brouillon')).toBeVisible();
  await page.getByRole('button', { name: 'Tout déplier' }).click();
  await expect(page.locator('.fold[aria-expanded="false"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Abandonner' }).click();
});

test('extraction : nouveau projet depuis un site, inventaire, brouillons, diff et validation', async ({ page }) => {
  // Inventaire de fixture (DS_STUDIO_EXTRACT_FIXTURE, scripts/e2e-server.mjs) : aucun réseau.
  // Parcours long (création, panneau, diff, validation) : 30 s, runners Windows lents.
  test.setTimeout(30_000);
  await page.goto('/');
  await page.getByRole('button', { name: /Nouveau projet/ }).click();
  const form = page.getByRole('form', { name: 'Nouveau projet' });
  await form.getByLabel('Nom').fill('Depuis un site');
  await form.getByLabel('Adresse du site (facultatif)').fill('atelier-fixture');
  await form.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(form.getByRole('alert')).toContainText('Adresse du site attendue');
  await form.getByLabel('Adresse du site (facultatif)').fill('https://atelier-fixture.example/');
  await form.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(page).toHaveURL(/#\/p\/depuis-un-site$/);

  const panel = page.getByRole('region', { name: 'Extraction du site' });
  await expect(panel.getByRole('heading', { name: 'Styles lus sur atelier-fixture.example' })).toBeVisible();
  const colours = panel.getByRole('list', { name: 'Couleurs du site' });
  await expect(colours).toContainText('#2563EB');
  await expect(colours.locator('li', { hasText: '#2563EB' })).toContainText('marque');
  await expect(panel).toContainText('Inter');
  await expect(panel).toContainText('Ombres : 1 relevée(s)');
  await expect(panel.getByText(/\d+ changement\(s\) proposé\(s\)/)).toBeVisible();
  const ramp = panel.getByRole('list', { name: 'Gamme de marque proposée' });
  await expect(ramp.locator('li', { hasText: '600' })).toContainText('#2563EB');

  // Autre teinte choisie comme marque : la gamme du panneau suit, et c'est
  // exactement elle qui arrive en brouillon puis dans l'état enregistré.
  await panel.getByRole('button', { name: '#0D9488' }).click();
  await expect(panel.getByRole('button', { name: '#0D9488' })).toHaveAttribute('aria-pressed', 'true');
  await expect(ramp.locator('li', { hasText: '600' })).toContainText('#0D9488');
  await expect(colours.locator('li', { hasText: '#0D9488' })).toContainText('marque');
  await expect(colours.locator('li', { hasText: '#EA580C' })).not.toContainText('danger');
  await page.screenshot({ path: 'test-results/extraction-panneau.png', fullPage: false });

  await panel.getByRole('button', { name: 'Mettre en brouillon' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'lus sur le site mis en brouillon' })).toBeVisible();
  await expect.poll(() => previewVar(page, '--color-brand-600')).toBe('#0D9488');
  await validate(page);

  const headers = { 'X-DS-Project': 'depuis-un-site' };
  const state = await (await page.request.get('/api/state', { headers })).json();
  expect(state.revision).toBe(1);
  expect(state.set.tokens['color/brand/600'].$values.default).toBe('#0D9488');
  expect(state.set.tokens['font/family/sans'].$values.default).toBe('Inter');
  const config = await (await page.request.get('/api/config', { headers })).json();
  expect(config.site).toEqual({ url: 'https://atelier-fixture.example/', pages: ['/'] });
  await page.getByRole('button', { name: 'Tout déplier' }).click();
  await page.screenshot({ path: 'test-results/extraction-valide.png', fullPage: false });
});

test('dépôt : nouveau projet depuis un dépôt GitHub, tokens repris, plan, brouillon, diff et relecture', async ({ page }) => {
  // Connexion Pro puis GitHub contre les faux serveurs ; archive fictive de
  // `dev-e2e/site-vitrine` (tests/e2e/fake-api.ts). Aucun réseau.
  test.setTimeout(60_000);
  await page.getByRole('button', { name: /^Compte,/ }).click();
  const form = page.getByRole('form', { name: 'Compte DS-Studio' });
  await form.getByLabel('Adresse mail').fill('associe@example.com');
  await form.getByLabel('Mot de passe').fill('mot-de-passe-de-test');
  await form.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('region', { name: 'Compte' })).toContainText('Pro (offert)');
  await page.getByRole('button', { name: '← Retour' }).click();
  // Pas encore lié : le bouton de la barre propose la connexion et mène à Réglages.
  await page.getByRole('button', { name: 'Connecter GitHub' }).click();
  await expect(page).toHaveURL(/#\/reglages$/);
  const github = page.getByRole('region', { name: 'GitHub' });
  await expect(github).not.toContainText('Réservé à DS-Studio Pro');
  const popup = page.waitForEvent('popup');
  await github.getByRole('button', { name: 'Connecter GitHub' }).click();
  await (await popup).close();
  await expect(github).toContainText('dev-e2e', { timeout: 15_000 });

  // Accueil : bouton GitHub (connecté) → formulaire avec le dépôt choisi et le nom repris.
  await page.goto('/');
  await expect(page.getByText('Connecté en tant que')).toContainText('dev-e2e');
  await page.getByRole('button', { name: 'Nouveau projet depuis un dépôt' }).click();
  const create = page.getByRole('form', { name: 'Nouveau projet' });
  await expect(create.getByLabel('Dépôt GitHub (facultatif)')).toHaveValue('dev-e2e/site-vitrine');
  await expect(create.getByLabel('Nom')).toHaveValue('site-vitrine');
  await create.getByLabel('Nom').fill('Depuis un dépôt');
  await create.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(page).toHaveURL(/#\/p\/depuis-un-depot$/);

  const panel = page.getByRole('region', { name: 'Dépôt GitHub' });
  await expect(panel.getByRole('heading', { name: 'Dépôt dev-e2e/site-vitrine' })).toBeVisible();
  await expect(panel).toContainText('commit e2e0c0d');
  await expect(panel).toContainText('tokens déclarés dans le code');
  await expect(panel.getByRole('list', { name: 'Plus grands écarts' })).toContainText('#15223E');
  await expect(panel).toContainText('--shadow-card');
  // Listes repliées (details fermés) : hors de l'arbre d'accessibilité, lues par leur texte.
  await expect(panel.locator('ul[aria-label="Valeurs sans token"]')).toContainText('11px');
  await page.screenshot({ path: 'test-results/depot-panneau.png', fullPage: false });

  await panel.getByRole('button', { name: 'Mettre en brouillon' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'lus dans le dépôt mis en brouillon' })).toBeVisible();
  await expect.poll(() => previewVar(page, '--color-moss-500')).toBe('#3A7D44');
  await validate(page);

  const headers = { 'X-DS-Project': 'depuis-un-depot' };
  const state = await (await page.request.get('/api/state', { headers })).json();
  expect(state.revision).toBe(1);
  expect(state.set.tokens['bg/brand'].$values.light).toBe('{color/moss/500}');
  expect(state.set.tokens['font/size/body'].$values).toEqual({ desktop: 17, mobile: 15 });
  expect(state.set.tokens['color/neutral/500']).toBeUndefined();
  const config = await (await page.request.get('/api/config', { headers })).json();
  expect(config.github).toMatchObject({ repo: 'dev-e2e/site-vitrine', base: 'main', source: 'repo', subdir: null });
  const plan = await (await page.request.get('/api/repo/plan', { headers })).json();
  expect(plan.commit).toBe('e2e0c0de');
  expect(plan.entryCount).toBeGreaterThan(0);
  expect(JSON.stringify(plan)).not.toMatch(/ghu_|ghr_/);

  // Bouton GitHub de la barre : dernier plan, puis relecture en rattachement : rien à reprendre.
  await page.getByRole('button', { name: 'GitHub', exact: true }).click();
  await expect(panel.locator('ul[aria-label="Fichiers du dépôt"]')).toContainText('src/components/Card.css');
  await panel.getByRole('button', { name: 'Relire le dépôt' }).click();
  await expect(panel.getByRole('button', { name: 'Rien à reprendre' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Fermer le dépôt' }).click();

  // Couche sémantique (recette du 2026-11-09) : couleur à plat → primitive de palette + rôle.
  await page.getByRole('button', { name: 'GitHub', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Proposer une couche sémantique' })).toBeVisible();
  await page.screenshot({ path: 'test-results/depot-semantique.png', fullPage: false });
  await panel.getByRole('button', { name: 'Proposer une couche sémantique' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'passée(s) en tokens sémantiques' })).toBeVisible();
  await validate(page);
  const layered = await (await page.request.get('/api/state', { headers })).json();
  expect(layered.set.tokens['color/paper']).toMatchObject({ $collection: 'tokens', $values: { light: '{color/neutral/50}' } });
  expect(layered.set.tokens['color/neutral/50'].$values.default).toBe('#FBF8F1');

  // Acceptation (G5) : PR qui modifie le code du dépôt, par la connexion GitHub de l'app.
  await page.getByRole('button', { name: 'Accepter cette version' }).click();
  const review = page.getByRole('dialog');
  await expect(review).toContainText('branche ds-studio/design-system');
  await review.getByRole('button', { name: 'Accepter v2' }).click();
  const pr = page.getByRole('status').filter({ hasText: 'Pull request ouverte' });
  await expect(pr).toContainText('/dev-e2e/site-vitrine/pull/1');
  await expect(pr).toContainText('4 valeur(s) en dur remplacée(s)');
  await page.screenshot({ path: 'test-results/depot-pr.png', fullPage: false });

  // G6 : l'agent nomme les valeurs sans token, après l'écran de consentement.
  await page.getByRole('button', { name: 'GitHub', exact: true }).click();
  await panel.getByRole('button', { name: 'Demander à l’agent de nommer les tokens' }).click();
  const consent = panel.getByRole('group', { name: 'Envoi à l’agent' });
  await expect(consent).toContainText('src/components/Card.css');
  await expect(consent).toContainText('ZDR');
  await consent.getByText('Voir exactement ce qui part').click();
  await expect(consent.locator('.repo-excerpts')).toContainText('.card');
  await expect(consent.locator('.repo-excerpts')).toContainText('margin: 11px');
  await page.screenshot({ path: 'test-results/depot-agent-consentement.png', fullPage: false });
  // Annuler : rien ne part, retour au plan ; nouvel aperçu à chaque demande.
  await consent.getByRole('button', { name: 'Annuler' }).click();
  await expect(consent).toBeHidden();
  await panel.getByRole('button', { name: 'Demander à l’agent de nommer les tokens' }).click();
  await consent.getByRole('button', { name: /^Envoyer ces \d+ lignes à l’agent$/ }).click();
  const agent = panel.getByLabel('Proposition de l’agent');
  await expect(agent).toContainText('Marge des cartes.');
  await expect(agent).toContainText('+ space/card-gap');
  await agent.getByRole('button', { name: 'Mettre en brouillon' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'de l’agent (dépôt) mis en brouillon' })).toBeVisible();
  await validate(page);
  const named = await (await page.request.get('/api/state', { headers })).json();
  expect(named.set.tokens['space/card-gap']).toMatchObject({ $type: 'dimension', $values: { default: 11 } });

  await page.getByRole('button', { name: 'Réglages' }).click();
  await github.getByRole('button', { name: 'Déconnecter GitHub' }).click();
  await expect(github.getByRole('button', { name: 'Connecter GitHub' })).toBeEnabled();
  await page.getByRole('link', { name: /associe@example\.com/ }).click();
  await page.getByRole('region', { name: 'Compte' }).getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(form).toBeVisible();
});
