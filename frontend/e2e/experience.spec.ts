import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const password = readFileSync('../.env', 'utf8')
  .split(/\r?\n/)
  .find((s) => s.startsWith('DEMO_PASSWORD='))!
  .slice(14);

for (const width of [1366, 390])
  for (const theme of ['light', 'dark']) {
    test(`workspace experience ${width} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.addInitScript((theme) => localStorage.setItem('talentflow-theme', theme), theme);
      mkdirSync('../docs/screenshots/pro', { recursive: true });
      const capture = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({
          path: `../docs/screenshots/pro/${name}-${width}-${theme}.png`,
          fullPage: true,
          animations: 'disabled',
        });
      };
      await page.goto('/careers/nova');
      await expect(page.locator('.job-card').first()).toBeVisible();
      await expect(page.locator('.career-hero .opportunity-preview').first()).toBeVisible();
      await page.getByRole('link', { name: 'Explorer les opportunités' }).click();
      await expect(page.locator('#opportunities')).toBeInViewport();
      await expect(page).toHaveURL(/careers\/nova/);
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture('careers-nova');
      await page.locator('.opportunity-preview').first().click();
      await expect(page.getByRole('dialog', { name: /Développeur/ })).toBeVisible();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Postuler à cette offre' })
        .click();
      await expect(page).toHaveURL(/login$/);
      if (width === 1366) await capture('login');
      await page.getByLabel('Email', { exact: true }).fill('manager@atlas.test');
      await page.getByLabel('Mot de passe', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
      await expect(page).toHaveURL(/dashboard$/);
      await expect(page.locator('tf-area-chart svg')).toBeVisible();
      await capture('dashboard');
      if (width === 1366) {
        await page
          .getByRole('textbox', { name: 'Recherche globale de candidatures' })
          .fill('salma.demo');
        await page.getByRole('button', { name: 'Lancer la recherche globale' }).click();
        await expect(page).toHaveURL(/applications\?q=salma.demo/);
        await expect(page.locator('tbody')).toContainText('salma.demo');
      }
      await page.goto('/reports');
      await expect(page.locator('tf-area-chart svg')).toBeVisible();
      await capture('reports');
      await page.goto('/applications');
      await page.getByRole('button', { name: 'Kanban', exact: true }).click();
      await expect(page.locator('.kanban-card').first()).toBeVisible();
      await capture('kanban');
      await page
        .getByRole('button', {
          name: theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre',
          exact: true,
        })
        .click();
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        theme === 'dark' ? 'light' : 'dark',
      );
      expect(errors).toEqual([]);
    });
  }
