import { test, expect, Page, APIRequestContext } from '@playwright/test';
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

async function login(page: Page, email: string, pwd = password) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(pwd);
  await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
  await expect(page).toHaveURL(/\/(dashboard|candidate)(\?|$)/);
  await expect(page.locator('.loading')).toHaveCount(0);
}
async function verificationToken(api: APIRequestContext, email: string) {
  let token = '';
  await expect
    .poll(
      async () => {
        const list = await (await api.get(mail + '/api/v1/messages')).json();
        const item = list.messages.find((m: { To: { Address: string }[] }) =>
          m.To.some((t) => t.Address === email),
        );
        if (!item) return false;
        const message = await (await api.get(mail + '/api/v1/message/' + item.ID)).json();
        token = message.Text.match(/verify-email\?token=([A-Fa-f0-9]+)/)?.[1] || '';
        return !!token;
      },
      { timeout: 20000 },
    )
    .toBe(true);
  return token;
}
async function openDossier(page: Page, name: string) {
  await page.goto('/applications?q=' + encodeURIComponent(name));
  await page
    .locator('tbody tr')
    .filter({ hasText: name })
    .getByRole('button', { name: /Ouvrir/ })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test('independent panel reviews, reasoned conclusion and a public candidate handoff work together', async ({
  browser,
}) => {
  test.setTimeout(180000);
  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext(),
    browser.newContext(),
  ]);
  const [manager, recruiter, candidate] = await Promise.all(contexts.map((c) => c.newPage()));
  const errors: string[] = [];
  for (const page of [manager, recruiter, candidate])
    page.on('pageerror', (e) => errors.push(e.message));
  const id = randomUUID().slice(0, 8),
    name = 'Parcours Démo ' + id,
    email = `journey-browser-${id}@example.test`,
    pwd = 'Journey-' + randomUUID();
  try {
    await login(manager, 'manager@atlas.test');
    await login(recruiter, 'recruiter@atlas.test');
    expect(
      (await candidate.request.post('/api/auth/register', { headers, data: { name, email } })).ok(),
    ).toBe(true);
    const token = await verificationToken(candidate.request, email);
    expect(
      (
        await candidate.request.post('/api/auth/verify-email', {
          headers,
          data: { token, password: pwd },
        })
      ).ok(),
    ).toBe(true);
    await login(candidate, email, pwd);
    const upload = await candidate.request.post('/api/candidate/documents', {
      headers,
      multipart: {
        file: {
          name: 'CV-journey.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from(
            '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
          ),
        },
      },
    });
    expect(upload.ok(), await upload.text()).toBe(true);
    const cv = await upload.json();
    const created = await manager.request.post('/api/jobs', {
      headers,
      data: {
        title: 'Poste Decision Room ' + id,
        location: 'Casablanca',
        description: 'Parcours de démonstration fictif.',
      },
    });
    const job = await created.json();
    expect(
      (
        await manager.request.patch(`/api/jobs/${job.id}`, {
          headers,
          data: { state: 'Published', version: 1 },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await candidate.request.post(`/api/candidate/jobs/${job.id}/apply`, {
          headers,
          data: { cvId: cv.id, message: 'Mon projet de démonstration.' },
        })
      ).ok(),
    ).toBe(true);
    const list = await (
      await manager.request.get('/api/lists/applications?q=' + encodeURIComponent(email))
    ).json();
    const application = list.items[0];

    await openDossier(manager, name);
    await manager.getByRole('button', { name: 'Decision Room', exact: true }).click();
    await manager
      .getByLabel('Critères d’évaluation')
      .fill('Résolution de problèmes\nCollaboration');
    const picker = manager.locator('.member-picker');
    await picker.getByRole('checkbox', { name: 'Responsable Atlas Digital', exact: true }).check();
    await picker.getByRole('checkbox', { name: 'Recruteur Atlas Digital', exact: true }).check();
    await manager.getByRole('button', { name: 'Ouvrir la Decision Room' }).click();
    await expect(manager.locator('.room-panel li')).toHaveCount(2);
    for (const criterion of ['Résolution de problèmes', 'Collaboration']) {
      await manager
        .getByLabel('Niveau — ' + criterion)
        .selectOption({ label: '3 · Niveau attendu' });
      await manager
        .getByLabel('Preuve — ' + criterion)
        .fill('PREUVE INTERNE : exemple concret expliqué pendant la rencontre.');
    }
    await manager
      .getByLabel('Votre synthèse')
      .fill('SYNTHÈSE INTERNE : des preuves solides et un point à discuter.');
    await manager.getByLabel('Votre recommandation').selectOption('Advance');
    await manager.getByRole('button', { name: 'Remettre mon avis définitif' }).click();
    await expect(manager.locator('.room-status')).toContainText('1 / 2');

    await openDossier(recruiter, name);
    await recruiter.getByRole('button', { name: 'Decision Room', exact: true }).click();
    await expect(recruiter.locator('.room-status')).toContainText('1 / 2');
    await expect(recruiter.locator('tf-decision-room')).not.toContainText('PREUVE INTERNE');
    const hidden = await (
      await recruiter.request.get(`/api/applications/${application.id}/decision`)
    ).json();
    expect(JSON.stringify(hidden)).not.toContain('PREUVE INTERNE');
    for (const criterion of ['Résolution de problèmes', 'Collaboration']) {
      await recruiter
        .getByLabel('Niveau — ' + criterion)
        .selectOption({ label: '1 · À développer' });
      await recruiter
        .getByLabel('Preuve — ' + criterion)
        .fill('Autre exemple observé : un raisonnement à clarifier.');
    }
    await recruiter
      .getByLabel('Votre synthèse')
      .fill('Approfondir les exemples avant de continuer.');
    await recruiter.getByLabel('Votre recommandation').selectOption('Hold');
    await recruiter.getByRole('button', { name: 'Remettre mon avis définitif' }).click();
    await expect(recruiter.locator('.criterion-comparison')).toHaveCount(2);
    await expect(recruiter.locator('.criterion-comparison').first()).toContainText(
      'Écart à discuter',
    );
    await manager.getByRole('button', { name: 'Actualiser la salle' }).click();
    await manager.locator('select[name="conclusion"]').selectOption('Hold');
    await manager
      .getByLabel('Justification de la conclusion')
      .fill('Décision discutée : une seconde rencontre permettra de clarifier les écarts.');
    await manager.getByLabel('J’ai relu les avis').check();
    await manager.getByRole('button', { name: 'Enregistrer la conclusion' }).click();
    await expect(manager.locator('.room-conclusion')).toContainText('Approfondir');
    expect(
      (await (await manager.request.get(`/api/applications/${application.id}`)).json()).status,
    ).toBe('Received');

    await manager.getByRole('button', { name: 'Candidate Journey', exact: true }).click();
    await manager.getByRole('button', { name: 'Définir la prochaine étape' }).click();
    await manager
      .getByLabel('Prochaine étape', { exact: true })
      .fill('Préparer un exemple de projet');
    await manager
      .getByLabel('Informations utiles au candidat')
      .fill('Présentez le contexte et votre contribution.');
    await manager.getByLabel('À qui de jouer ?').selectOption('Candidate');
    await manager
      .getByLabel('Échéance de cette étape')
      .fill(new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 16));
    await manager.getByLabel('J’ai relu cette étape').check();
    await manager.getByRole('button', { name: 'Publier la prochaine étape' }).click();
    await expect(manager.locator('.journey-promise')).toContainText(
      'Préparer un exemple de projet',
    );

    await candidate.goto('/candidate');
    await candidate
      .locator('tbody tr')
      .filter({ hasText: job.title })
      .getByRole('button', { name: 'Voir mon suivi' })
      .click();
    await expect(candidate.locator('.journey-promise')).toContainText(
      'Préparer un exemple de projet',
    );
    await expect(candidate.getByRole('dialog')).not.toContainText('INTERNE');
    expect(
      (await candidate.request.get(`/api/applications/${application.id}/decision`)).status(),
    ).toBe(403);
    await candidate.getByRole('button', { name: 'J’ai terminé cette étape' }).click();
    await expect(candidate.locator('.journey-promise')).toContainText('LE RELAIS EST PASSÉ');
    await manager.getByRole('button', { name: 'Fermer', exact: true }).click();
    await manager.getByRole('button', { name: 'Actualiser les suivis' }).click();
    const attention = manager.locator('.journey-attention li').filter({ hasText: name });
    await expect(attention).toContainText('Le candidat a terminé');

    mkdirSync('../test-results/decision-journey', { recursive: true });
    await manager.screenshot({
      path: '../test-results/decision-journey/attention-desktop.png',
      fullPage: true,
    });
    await attention.getByRole('button', { name: /Accompagner/ }).click();
    await manager.getByRole('button', { name: 'Decision Room', exact: true }).click();
    await manager.screenshot({
      path: '../test-results/decision-journey/decision-desktop.png',
      fullPage: true,
    });
    await candidate.setViewportSize({ width: 360, height: 800 });
    await candidate.screenshot({
      path: '../test-results/decision-journey/journey-mobile.png',
      fullPage: true,
    });
    expect(
      await candidate.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await manager.setViewportSize({ width: 360, height: 800 });
    await manager.screenshot({
      path: '../test-results/decision-journey/decision-mobile.png',
      fullPage: true,
    });
    expect(
      await manager.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await manager.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await manager.screenshot({
      path: '../test-results/decision-journey/decision-mobile-dark.png',
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
