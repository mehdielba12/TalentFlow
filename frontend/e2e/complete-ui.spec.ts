import { test, expect, Page } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const password = readFileSync('../.env', 'utf8')
  .split(/\r?\n/)
  .find((line) => line.startsWith('DEMO_PASSWORD='))!
  .slice(14);
async function login(page: Page, email = 'manager@atlas.test') {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
  await expect(page).toHaveURL(/\/(dashboard|candidate)(\?|$)/);
  await expect(page.locator('h1')).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
}

test('3D scene uses pointer perspective and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/careers/atlas');
  const scene = page.locator('tf-scene');
  await expect(scene).toHaveAttribute('aria-hidden', 'true');
  const box = await scene.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width * 0.8, box!.y + box!.height * 0.3);
  await expect
    .poll(() => scene.evaluate((e) => e.style.getPropertyValue('--scene-x')))
    .not.toBe('');
  await page.mouse.move(5, 5);
  await expect.poll(() => scene.evaluate((e) => e.style.getPropertyValue('--scene-x'))).toBe('');
  await page.locator('#career-process').scrollIntoViewIfNeeded();
  await expect(scene).toHaveClass(/scene-paused/);
  await scene.scrollIntoViewIfNeeded();
  await expect(scene).not.toHaveClass(/scene-paused/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() => scene.locator('.cube').evaluate((e) => getComputedStyle(e).animationName))
    .toBe('none');
  await page.mouse.move(box!.x + box!.width * 0.8, box!.y + box!.height * 0.3);
  await expect.poll(() => scene.evaluate((e) => e.style.getPropertyValue('--scene-x'))).toBe('');
});

test('quick navigation supports keyboard, focus restoration, search and role boundaries', async ({
  page,
}) => {
  await login(page);
  const trigger = page.getByRole('button', { name: 'Navigation rapide', exact: true });
  await trigger.focus();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Où souhaitez-vous aller ?' });
  const query = page.getByRole('combobox', { name: 'Rechercher dans la navigation' });
  await expect(query).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(dialog.locator('[aria-selected="true"]')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await query.fill('Rapports');
  await query.press('Enter');
  await expect(page).toHaveURL(/reports$/);
  await expect(page.locator('main')).toBeFocused();
  await page.keyboard.press('Control+k');
  await query.fill('no-existing-candidate-quick-search');
  await query.press('Enter');
  await expect(page).toHaveURL(/applications\?q=no-existing-candidate-quick-search/);
  await expect(page.getByRole('textbox', { name: 'Rechercher', exact: true })).toHaveValue(
    'no-existing-candidate-quick-search',
  );
  await page.goto('/settings');
  await page.getByRole('button', { name: /Préférences des emails/ }).click();
  await expect(page.locator('#settings-emails')).toBeFocused();
  await page.getByRole('button', { name: 'Se déconnecter', exact: true }).click();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option', { name: /^Services/ })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /^Équipe/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await login(page, 'viewer@atlas.test');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option', { name: /^Services/ })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /^Équipe/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('offer detail keeps company, returns focus and opens the real application flow', async ({
  page,
}) => {
  await page.goto('/careers/nova');
  const opener = page.locator('.opportunity-preview').first();
  await opener.click();
  await expect(page.getByRole('dialog')).toContainText('Le poste, en détail');
  await expect(page.getByRole('button', { name: 'Fermer l’offre', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.offer-detail'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(/careers\/nova/);
  await opener.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Postuler à cette offre' }).click();
  await expect(page).toHaveURL(/login$/);
});

test('report presets use applied UTC cohorts and retain export parameters', async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  await expect(page.locator('tf-area-chart svg')).toBeVisible();
  await page.getByRole('button', { name: '7 jours', exact: true }).click();
  await expect(page.locator('tf-area-chart tbody tr')).toHaveCount(7);
  await expect(page.getByRole('link', { name: 'Exporter PDF' })).toHaveAttribute(
    'href',
    /from=.*to=/,
  );
  await page.getByRole('button', { name: '30 jours', exact: true }).click();
  await expect(page.locator('tf-area-chart tbody tr')).toHaveCount(30);
  await page.getByRole('button', { name: 'Tout', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Exporter PDF' })).toHaveAttribute(
    'href',
    '/api/reports/pdf?',
  );
});

for (const width of [1366, 390])
  for (const theme of ['light', 'dark']) {
    test(`complete route gallery ${width} ${theme}`, async ({ page }) => {
      test.setTimeout(150000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.addInitScript((theme) => localStorage.setItem('talentflow-theme', theme), theme);
      const directory = '../docs/screenshots/complete';
      mkdirSync(directory, { recursive: true });
      async function capture(name: string) {
        await expect(page.locator('.loading')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          name,
        ).toBe(true);
        await page.screenshot({
          path: `${directory}/${name}-${width}-${theme}.png`,
          fullPage: true,
          animations: 'disabled',
        });
        await page.screenshot({
          path: `${directory}/${name}-${width}-${theme}-viewport.png`,
          fullPage: false,
          animations: 'disabled',
        });
      }
      for (const route of [
        'careers/nova',
        'login',
        'register',
        'forgot-password',
        'verify-email',
        'reset-password',
        'accept-invitation',
      ]) {
        await page.goto('/' + route);
        await expect(page.locator('h1')).toBeVisible();
        await capture(route.replace('/', '-'));
      }
      await login(page);
      for (const route of [
        'dashboard',
        'jobs',
        'applications',
        'interviews',
        'reports',
        'users',
        'settings',
        'integrations',
        'notifications',
        'operations',
      ]) {
        await page.goto('/' + route);
        await expect(page.locator('h1')).toBeVisible();
        if (route === 'applications')
          await page.getByRole('button', { name: 'Kanban', exact: true }).click();
        if (route === 'reports') await expect(page.locator('tf-area-chart svg')).toBeVisible();
        if (route === 'integrations')
          expect(
            await page
              .locator('.integration-intro h2')
              .evaluate((e) => e.getBoundingClientRect().width),
          ).toBeGreaterThan(170);
        await capture(route);
      }
      await page.getByRole('button', { name: 'Se déconnecter', exact: true }).click();
      await login(page, 'youssef.demo@talentflow.test');
      await capture('candidate');
      await page.getByRole('link', { name: /Documents/ }).click();
      await expect(page).toHaveURL(/candidate/);
      await page.getByRole('button', { name: 'Voir mon suivi' }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.locator('.journey-steps')).toBeVisible();
      await capture('candidate-journal');
      expect(errors).toEqual([]);
    });
  }
