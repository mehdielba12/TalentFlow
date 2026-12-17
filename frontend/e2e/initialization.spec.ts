import { test, expect } from '@playwright/test';

// Use the running frontend with controlled API responses, without relying on demo data.
// Actual Production bootstrap/login is covered separately by xUnit.
for (const scenario of [
  'first company',
  'route company',
  'no companies',
  'profile failure',
  'company list failure',
]) {
  test(`initialization: ${scenario}`, async ({ page }) => {
    let authenticated = scenario.includes('failure');
    const companies =
      scenario === 'no companies'
        ? []
        : [
            { slug: 'entreprise', name: 'Mon entreprise' },
            { slug: 'autre', name: 'Autre entreprise' },
          ];
    const slugs: string[] = [];
    const session = {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'Responsable',
      role: 'Manager',
    };
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/api/')) {
        if (path === '/api/auth/me')
          return route.fulfill({ status: authenticated ? 200 : 401, json: session });
        if (path === '/api/auth/login') {
          authenticated = true;
          return route.fulfill({ json: session });
        }
        if (path === '/api/public/companies')
          return route.fulfill({
            status: scenario === 'company list failure' ? 503 : 200,
            json: companies,
          });
        if (path.startsWith('/api/public/')) {
          const slug = path.split('/')[3];
          slugs.push(slug);
          if (scenario === 'profile failure' || !companies.some((c) => c.slug === slug))
            return route.fulfill({ status: 404, json: { detail: 'Entreprise introuvable.' } });
          return route.fulfill({
            json: path.endsWith('/company')
              ? {
                  name: companies.find((c) => c.slug === slug)!.name,
                  description: '',
                  website: '',
                  has_logo: false,
                }
              : path.endsWith('/page')
                ? { items: [], total: 0, page: 1, pageSize: 10 }
                : [],
          });
        }
        const responses: Record<string, unknown> = {
          '/api/lists/applications': { items: [], total: 0, page: 1, pageSize: 5 },
          '/api/lists/interviews': { items: [], total: 0, page: 1, pageSize: 5 },
          '/api/dashboard': {
            company: 'Mon entreprise',
            published_jobs: 0,
            applications: 0,
            received: 0,
            hired: 0,
            upcoming: 0,
          },
          '/api/pipeline': { transitions: {} },
          '/api/applications/page': { items: [], total: 0, page: 1, pageSize: 10 },
          '/api/notifications': { items: [], counts: { total: 0, unread: 0 } },
          '/api/admin/invitations': [],
        };
        return route.fulfill({ json: responses[path] ?? [] });
      }
    });

    await page.goto(
      `/${scenario.includes('failure') ? 'dashboard' : scenario === 'route company' ? 'careers/autre' : 'careers'}`,
    );
    if (scenario.includes('failure')) {
      await expect(page.getByRole('heading', { name: 'Vue d’ensemble' })).toBeVisible();
      await expect(page.getByText('Mon entreprise', { exact: true }).first()).toBeVisible();
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Vue d’ensemble' })).toBeVisible();
      await expect(page.getByText('Mon entreprise', { exact: true }).first()).toBeVisible();
    } else if (scenario === 'no companies') {
      await expect(page.getByText('Aucune entreprise disponible pour le moment.')).toBeVisible();
      expect(slugs).toEqual([]);
    } else {
      await expect(
        page.getByRole('heading', {
          name: scenario === 'route company' ? 'Autre entreprise' : 'Mon entreprise',
          exact: true,
        }),
      ).toBeVisible();
      expect(slugs).toContain(scenario === 'route company' ? 'autre' : 'entreprise');
      expect(slugs).not.toContain('atlas');
      await page.getByRole('button', { name: 'Se connecter', exact: false }).first().click();
      await page.getByLabel('Email', { exact: true }).fill('manager@entreprise.test');
      await page.getByLabel('Mot de passe', { exact: true }).fill('integration-demo-password');
      await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Vue d’ensemble' })).toBeVisible();
    }
  });
}
