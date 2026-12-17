import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
const password =
  process.env.DEMO_PASSWORD ||
  readFileSync('../.env', 'utf8')
    .split(/\r?\n/)
    .find((line) => line.startsWith('DEMO_PASSWORD='))!
    .slice(14);
async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
  await expect(page).toHaveURL(/dashboard$/);
}
test('debounced filters survive refresh and calendar supports day view at 360px', async ({
  page,
}) => {
  await login(page, 'recruiter@atlas.test');
  await page.goto('/applications');
  await page.getByRole('textbox', { name: 'Rechercher', exact: true }).fill('shareable-filter');
  await expect(page).toHaveURL(/q=shareable-filter/);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Rechercher', exact: true })).toHaveValue(
    'shareable-filter',
  );
  await page.locator('.sidebar').getByRole('button', { name: 'Entretiens', exact: false }).click();
  await page.getByRole('button', { name: 'Jour', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Calendrier hebdomadaire' })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page
    .locator('.sidebar')
    .getByRole('button', { name: 'Candidatures', exact: false })
    .click();
  await expect(page.getByRole('textbox', { name: 'Rechercher', exact: true })).toHaveValue(
    'shareable-filter',
  );
});

test('live changes refresh another recruiter in the same company and stay isolated', async ({
  browser,
}) => {
  const first = await browser.newContext(),
    second = await browser.newContext(),
    other = await browser.newContext();
  try {
    const writer = await first.newPage(),
      reader = await second.newPage(),
      outsider = await other.newPage();
    await login(writer, 'recruiter@atlas.test');
    await login(reader, 'manager@atlas.test');
    await login(outsider, 'manager@nova.test');
    const title = `Live ${Date.now()}`;
    const headers = { 'X-TalentFlow': 'web' };
    const offer = await writer.request.post('/api/jobs', {
      headers,
      data: { title, location: 'Rabat', description: 'Live regression' },
    });
    expect(offer.ok()).toBe(true);
    const job = await offer.json();
    await writer.request.patch(`/api/jobs/${job.id}`, {
      headers,
      data: { state: 'Published', version: job.version },
    });
    await writer.request.post(`/api/public/jobs/${job.id}/apply`, {
      headers,
      data: { name: title, email: `live-${Date.now()}@example.test`, message: '' },
    });
    const applications = await (
      await writer.request.get('/api/lists/applications?q=' + encodeURIComponent(title))
    ).json();
    const application = applications.items[0];
    await reader.goto('/applications?q=' + encodeURIComponent(title));
    await outsider.goto('/applications?q=' + encodeURIComponent(title));
    await expect(reader.locator('tbody')).toContainText(title);
    await expect(outsider.locator('tbody')).not.toContainText(title);
    // Negotiation alone does not mean the reader's actual SignalR connection is ready.
    await expect(
      reader.getByRole('status', { name: 'Synchronisation en temps réel' }),
    ).toContainText('Temps réel actif');
    await expect(
      outsider.getByRole('status', { name: 'Synchronisation en temps réel' }),
    ).toContainText('Temps réel actif');
    await writer.request.patch(`/api/applications/${application.id}/status`, {
      headers,
      data: { status: 'Shortlisted', version: application.version, note: '' },
    });
    await expect(reader.locator('tbody')).toContainText('Présélectionnée');
    await expect(outsider.locator('tbody')).not.toContainText(title);
  } finally {
    await first.close();
    await second.close();
    await other.close();
  }
});

test('Kanban drag updates the versioned application on the server', async ({ page }) => {
  await login(page, 'recruiter@atlas.test');
  const headers = { 'X-TalentFlow': 'web' },
    title = `Drag ${Date.now()}`;
  const job = await (
    await page.request.post('/api/jobs', {
      headers,
      data: { title, location: 'Rabat', description: 'Drag regression' },
    })
  ).json();
  await page.request.patch(`/api/jobs/${job.id}`, {
    headers,
    data: { state: 'Published', version: 1 },
  });
  await page.request.post(`/api/public/jobs/${job.id}/apply`, {
    headers,
    data: { name: title, email: `drag-${Date.now()}@example.test`, message: '' },
  });
  const records = await (
    await page.request.get('/api/lists/applications?q=' + encodeURIComponent(title))
  ).json();
  const application = records.items[0];
  await page.goto('/applications?q=' + encodeURIComponent(title));
  await page.getByRole('button', { name: 'Kanban', exact: true }).click();
  const card = page.locator('.kanban-card').filter({ hasText: title });
  const target = page
    .locator('.kanban-column')
    .filter({ has: page.locator('.kanban-title').filter({ hasText: 'Présélectionnée' }) });
  await expect(card).toBeVisible();
  await expect(page.locator('.kanban-board')).toHaveAttribute('aria-busy', 'false');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeInViewport();
  const start = await card.boundingBox(),
    end = await target.boundingBox();
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  await page.mouse.move(start!.x + start!.width / 2, start!.y + 25);
  await page.mouse.down();
  await page.mouse.move(start!.x + start!.width / 2 + 12, start!.y + 35, { steps: 5 });
  await page.mouse.move(end!.x + end!.width / 2, end!.y + 90, { steps: 20 });
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/applications/${application.id}`)).json()).status,
    )
    .toBe('Shortlisted');
  const updated = await (await page.request.get(`/api/applications/${application.id}`)).json();
  expect(updated.version).toBe(application.version + 1);
});
