import { test, expect, type Page } from '@playwright/test';
import { expectNoFrench } from './french.js';

// Version anglaise (lot 1) : parcours principal de l'app en anglais, sans
// aucun français visible. Projet vierge créé en anglais (Marmotte, projet
// d'exemple, a un contenu français). Serveur partagé avec studio.spec.ts :
// le français revient à la fin, même si une étape échoue.
test.describe.configure({ mode: 'serial' });

const setLang = async (page: Page, lang: 'fr' | 'en') => {
  const csrf = (await (await page.request.get('/api/bootstrap')).json()).csrf as string;
  const r = await page.request.post('/api/lang', { headers: { 'X-DS-Studio': csrf, 'Content-Type': 'application/json' }, data: { lang } });
  expect(r.ok()).toBe(true);
};
const main = (page: Page) => page.locator('body');

test('anglais : accueil, nouveau projet, planche, écrans d’exemple, versions, Moodboard, Lenny, réglages', async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => sessionStorage.setItem('ds-onboarding', '1'));
  await page.goto('/');
  await setLang(page, 'en');
  try {
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('button', { name: /New project/ }).first()).toBeVisible();
    await expectNoFrench(main(page));

    // Nouveau projet vierge : descriptions des tokens en anglais.
    await page.getByRole('button', { name: /New project/ }).first().click();
    const form = page.getByRole('form', { name: 'New project' });
    await expectNoFrench(form);
    await form.getByLabel('Name').fill('Ceramics studio');
    await form.getByLabel('Project brief').fill('Handmade, calm, earthy tones.');
    await form.getByRole('button', { name: 'Create project' }).click();
    await expect(page).toHaveURL(/#\/p\/ceramics-studio$/);
    await expect(page.locator('.bar .project')).toHaveText('Ceramics studio');

    // Un projet neuf s'ouvre sur le Moodboard.
    const steps = page.getByRole('navigation', { name: 'Project steps' });
    await expect(page.getByRole('heading', { name: 'Moodboard' }).first()).toBeVisible();
    await expectNoFrench(main(page));
    await page.screenshot({ path: 'test-results/en-moodboard.png', fullPage: true });

    // Planche Design system, sections dépliées.
    await steps.getByRole('button', { name: 'Design system' }).click();
    await page.getByRole('button', { name: 'Expand all' }).click();
    await expect(page.locator('.fold[aria-expanded="false"]')).toHaveCount(0);
    await expectNoFrench(main(page));
    await page.screenshot({ path: 'test-results/en-board.png', fullPage: true });

    // Écrans d'exemple de la preview.
    const picker = page.getByLabel('Preview screen');
    await expect(picker.locator('option')).toHaveText(['Components', 'Dashboard', 'Form', 'Blog post']);
    const frame = page.frameLocator('iframe[title="Design system preview"]');
    for (const screen of ['ds', 'dashboard', 'form', 'article']) {
      await picker.selectOption(screen);
      await expect(frame.getByRole('heading').first()).toBeVisible();
      await expectNoFrench(frame.locator('body'));
    }
    await page.screenshot({ path: 'test-results/en-preview.png', fullPage: true });

    // Onglet Fixes (fusion de rc.21) : un écart provoqué, puis corrigé.
    await page.getByLabel('space/sm', { exact: true }).fill('15');
    await steps.getByRole('button', { name: 'Fixes', exact: true }).click();
    await expect(page.locator('.corrections-total strong')).toHaveText('1');
    await expectNoFrench(main(page));
    await page.getByRole('button', { name: 'Fix all (1)' }).click();
    await expect(page.getByText('No issues across 4 rules.')).toBeVisible();
    await expectNoFrench(main(page));
    await steps.getByRole('button', { name: 'Design system', exact: true }).click();
    await expect(page.getByLabel('space/sm', { exact: true })).toHaveValue('16');

    // Versions : Comparer et Historique.
    await steps.getByRole('button', { name: 'Versions' }).click();
    await expectNoFrench(main(page));
    await page.getByRole('tab', { name: 'History' }).click();
    await expectNoFrench(main(page));

    // Lenny, sans compte.
    await page.getByRole('button', { name: 'Open Lenny, the assistant' }).click();
    await expectNoFrench(page.getByRole('complementary', { name: 'Lenny, the assistant' }));

    // Réglages et Compte.
    await page.goto('/#/reglages');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await expectNoFrench(main(page));
    await page.goto('/#/compte');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account');
    await expectNoFrench(main(page));
  } finally {
    await setLang(page, 'fr');
  }
});
