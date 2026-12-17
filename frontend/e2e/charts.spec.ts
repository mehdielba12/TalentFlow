import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const password = readFileSync('../.env', 'utf8')
  .split(/\r?\n/)
  .find((s) => s.startsWith('DEMO_PASSWORD='))!
  .slice(14);

for (const width of [1366, 390])
  for (const theme of ['light', 'dark']) {
    test(`charts ${width}px ${theme}: responsive, interactive and accessible`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.addInitScript((theme) => localStorage.setItem('talentflow-theme', theme), theme);
      await page.goto('/login');
      await page.getByLabel('Email', { exact: true }).fill('manager@atlas.test');
      await page.getByLabel('Mot de passe', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
      await expect(page).toHaveURL(/dashboard$/);
      mkdirSync('../docs/screenshots', { recursive: true });
      for (const route of ['dashboard', 'reports']) {
        await page.goto('/' + route);
        await expect(page.locator('tf-area-chart svg')).toBeVisible();
        await expect(page.locator('.chart-skeleton')).toHaveCount(0);
        await expect(page.locator('tf-funnel-chart [role="img"]')).toBeVisible();
        const chart = page.locator('tf-area-chart [tabindex]');
        await chart.focus();
        await chart.press('End');
        await expect(page.locator('.chart-tooltip')).toContainText('candidatures');
        await expect(page.locator('tf-area-chart table tbody tr')).toHaveCount(30);
        const legend = page.locator('tf-donut-chart button').first();
        await legend.click();
        await expect(legend).toHaveAttribute('aria-pressed', 'true');
        await legend.click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.locator('h1').click();
        await page.screenshot({
          path: `../docs/screenshots/${route}-${width}-${theme}-charts.png`,
          fullPage: true,
        });
        if (route === 'reports') {
          await page.getByText('Voir les données', { exact: true }).click();
          await expect(page.locator('details table')).toBeVisible();
          await expect(page.getByRole('link', { name: 'Exporter PDF' })).toHaveAttribute(
            'href',
            '/api/reports/pdf?',
          );
          const download = page.waitForEvent('download');
          await page.getByRole('link', { name: 'Exporter CSV' }).click();
          expect((await download).suggestedFilename()).toBe('candidatures.csv');
        }
      }
      expect(errors).toEqual([]);
    });
  }

test('report charts handle filtered dates, empty results, loading and errors', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('manager@atlas.test');
  await page.getByLabel('Mot de passe', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
  await expect(page).toHaveURL(/dashboard$/);
  await page.goto('/reports');
  await expect(page.locator('tf-area-chart svg')).toBeVisible();
  await page.getByLabel('Du', { exact: true }).fill('2000-01-01');
  await page.getByLabel('Au', { exact: true }).fill('2000-01-03');
  await page.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.locator('tf-area-chart tbody tr')).toHaveCount(3);
  await expect(page.locator('tf-donut-chart')).toContainText('Aucune donnée');
  await expect(page.getByRole('link', { name: 'Exporter PDF' })).toHaveAttribute(
    'href',
    /from=2000.*to=2000/,
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/reports?*', async (route) => {
    await gate;
    await route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: '{"detail":"Test indisponibilité"}',
    });
  });
  await page.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.locator('.chart-skeleton')).toHaveCount(5);
  release();
  await expect(page.locator('tf-area-chart [role="alert"]')).toContainText('Rapport indisponible');
});
