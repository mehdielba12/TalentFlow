import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const password =
  process.env.DEMO_PASSWORD ||
  readFileSync('../.env', 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('DEMO_PASSWORD='))!
    .slice(14);
const mail = process.env.MAILPIT_URL || 'http://host.docker.internal:8025';
const headers = { 'X-TalentFlow': 'web' };
test.use({ actionTimeout: 15000 });

test('journey responsibility, completion history, preferences and business-day settings work on desktop and mobile', async ({
  page,
  browser,
}) => {
  test.setTimeout(150000);
  expect(
    (
      await page.request.post('/api/auth/login', {
        headers,
        data: { email: 'manager@atlas.test', password },
      })
    ).ok(),
  ).toBe(true);
  const me = await (await page.request.get('/api/auth/me')).json();
  const baseline = await (await page.request.get('/api/journey/policy')).json();
  const candidateContext = await browser.newContext();
  const candidate = await candidateContext.newPage();
  const key = randomUUID().slice(0, 8),
    email = `automation-browser-${key}@example.test`,
    name = 'Suivi SLA ' + key,
    pwd = 'Journey-' + randomUUID();
  let policyChanged = false;
  try {
    expect(
      (await candidate.request.post('/api/auth/register', { headers, data: { name, email } })).ok(),
    ).toBe(true);
    let token = '';
    await expect
      .poll(
        async () => {
          const list = await (await candidate.request.get(mail + '/api/v1/messages')).json();
          const item = list.messages.find((m: { To: { Address: string }[] }) =>
            m.To.some((t) => t.Address === email),
          );
          if (!item) return false;
          const msg = await (
            await candidate.request.get(mail + '/api/v1/message/' + item.ID)
          ).json();
          token = msg.Text.match(/verify-email\?token=([A-Fa-f0-9]+)/)?.[1] || '';
          return !!token;
        },
        { timeout: 25000 },
      )
      .toBe(true);
    expect(
      (
        await candidate.request.post('/api/auth/verify-email', {
          headers,
          data: { token, password: pwd },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await candidate.request.post('/api/auth/login', { headers, data: { email, password: pwd } })
      ).ok(),
    ).toBe(true);
    const cv = await (
      await candidate.request.post('/api/candidate/documents', {
        headers,
        multipart: {
          file: {
            name: 'CV-sla.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from(
              '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
            ),
          },
        },
      })
    ).json();
    expect(cv.id).toBeTruthy();
    const job = await (
      await page.request.post('/api/jobs', {
        headers,
        data: {
          title: 'Poste SLA ' + key,
          location: 'Casablanca',
          description: 'Validation du parcours de recrutement.',
        },
      })
    ).json();
    expect(
      (
        await page.request.patch('/api/jobs/' + job.id, {
          headers,
          data: { state: 'Published', version: 1 },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await candidate.request.post('/api/candidate/jobs/' + job.id + '/apply', {
          headers,
          data: { message: 'Candidature de test', cvId: cv.id },
        })
      ).ok(),
    ).toBe(true);
    const applications = await (
      await candidate.request.get('/api/candidate/lists/applications')
    ).json();
    const application = applications.items.find(
      (a: { job_title: string }) => a.job_title === job.title,
    );
    expect(application).toBeTruthy();
    expect(
      (
        await page.request.put(`/api/applications/${application.id}/journey`, {
          headers,
          data: {
            nextStep: 'Préparer un exemple concret',
            details: 'Choisissez un projet à présenter.',
            actionOwner: 'Candidate',
            dueAt: new Date(Date.now() + 3 * 86400000).toISOString(),
            version: 0,
            responsibleUserId: me.id,
          },
        })
      ).ok(),
    ).toBe(true);
    const shared = await (
      await candidate.request.get(`/api/candidate/applications/${application.id}/journey`)
    ).json();
    expect(shared.plan.responsibleUserId).toBeNull();
    expect(
      (
        await candidate.request.post(
          `/api/candidate/applications/${application.id}/journey/complete`,
          { headers, data: { version: shared.plan.version } },
        )
      ).ok(),
    ).toBe(true);
    const history = await (
      await page.request.get(`/api/journey/events?application=${application.id}`)
    ).json();
    expect(
      history.items.filter((e: { kind: string }) => e.kind === 'CandidateCompleted'),
    ).toHaveLength(1);
    await page.goto('/applications?q=' + encodeURIComponent(name));
    const attention = page.locator('.journey-attention');
    await attention.getByText('Filtrer par un recruteur', { exact: true }).click();
    await attention.getByLabel('Rechercher un recruteur', { exact: true }).fill(me.name);
    await attention.getByRole('button', { name: 'Rechercher le responsable', exact: true }).click();
    await attention
      .getByRole('combobox', { name: 'Responsable du suivi', exact: true })
      .selectOption({ label: me.name });
    await expect(attention.getByText(name, { exact: true })).toBeVisible();
    await attention
      .getByRole('combobox', { name: 'Périmètre', exact: true })
      .selectOption({ label: 'Mes engagements' });
    await expect(attention.getByText(name, { exact: true })).toBeVisible();
    await attention.getByRole('button', { name: 'Accompagner ' + name, exact: true }).click();
    await page
      .getByRole('button', { name: 'Historique des déclenchements', exact: true })
      .scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Historique des déclenchements', exact: true }).click();
    await expect(page.getByText('Action terminée par le candidat', { exact: true })).toBeVisible();
    mkdirSync('../test-results/finalization/ui', { recursive: true });
    await page.locator('.automation li').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: '../test-results/finalization/ui/journey-history-desktop.png' });
    await page.goto('/settings');
    await page.getByLabel('Activer les relances automatiques').check();
    await page.getByLabel('Rappel avant échéance (jours ouvrés)', { exact: true }).fill('2');
    policyChanged = true;
    await page.getByRole('button', { name: 'Enregistrer les relances', exact: true }).click();
    await expect(
      page.getByText('Configuration des relances enregistrée.', { exact: true }),
    ).toBeVisible();
    const policy = await (await page.request.get('/api/journey/policy')).json();
    expect(policy.enabled).toBe(true);
    expect(policy.reminderDays).toBe(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole('heading', { name: 'Engagements et relances', exact: true })
      .scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.locator('#settings-journey .automation').screenshot({
      path: '../test-results/finalization/ui/journey-settings-mobile-light.png',
    });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.locator('#settings-journey .automation').screenshot({
      path: '../test-results/finalization/ui/journey-settings-mobile-dark.png',
    });
    await page.getByLabel('Relances du parcours par email', { exact: true }).check();
    await page.getByRole('button', { name: 'Enregistrer mes préférences', exact: true }).click();
    await expect(page.locator('.toast-stack [role="status"]')).toContainText(
      'Préférences enregistrées.',
    );
    const preferences = await (await page.request.get('/api/notifications/preferences')).json();
    expect(preferences.journey_email).toBe(true);
    expect(
      (
        await page.request.put('/api/notifications/preferences', {
          headers,
          data: {
            emailUpdates: preferences.email_updates,
            emailInterviews: preferences.email_interviews,
            journeyInApp: preferences.journey_in_app,
            journeyEmail: false,
          },
        })
      ).ok(),
    ).toBe(true);
  } finally {
    const prefs = await (await page.request.get('/api/notifications/preferences')).json();
    await page.request.put('/api/notifications/preferences', {
      headers,
      data: {
        emailUpdates: prefs.email_updates,
        emailInterviews: prefs.email_interviews,
        journeyInApp: prefs.journey_in_app,
        journeyEmail: false,
      },
    });
    if (policyChanged) {
      const current = await (await page.request.get('/api/journey/policy')).json();
      await page.request.put('/api/journey/policy', {
        headers,
        data: { ...baseline, version: current.version },
      });
    }
    await candidateContext.close();
  }
});

test('a temporary session-check outage keeps the current authenticated screen and offers recovery', async ({
  page,
}) => {
  expect(
    (
      await page.request.post('/api/auth/login', {
        headers,
        data: { email: 'manager@atlas.test', password },
      })
    ).ok(),
  ).toBe(true);
  await page.goto('/dashboard');
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 503, json: { detail: 'Indisponibilité de test' } }),
  );
  await page
    .getByRole('navigation', { name: 'Outils' })
    .getByRole('button', { name: 'Rapports', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText(
    'Impossible de vérifier votre accès. Réessayez lorsque le service sera disponible.',
  );
  await expect(page).toHaveURL(/\/dashboard/);
  await page.unroute('**/api/auth/me');
  await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Outils' })
    .getByRole('button', { name: 'Rapports', exact: true })
    .click();
  await expect(page).toHaveURL(/\/reports/);
});
