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

test('Talent Passport stays private, shares selected dated evidence and preserves the project cited by a panel', async ({
  browser,
}) => {
  test.setTimeout(180000);
  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext(),
    browser.newContext(),
  ]);
  const [candidate, manager, outsider] = await Promise.all(contexts.map((c) => c.newPage()));
  const errors: string[] = [];
  for (const page of [candidate, manager]) page.on('pageerror', (e) => errors.push(e.message));
  const id = randomUUID().slice(0, 8),
    name = 'Passport Démo ' + id,
    email = `passport-browser-${id}@example.test`,
    pwd = 'Passport-' + randomUUID();
  const projectTitle = 'Dashboard association ' + id;
  try {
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
    await candidate.getByRole('button', { name: 'Créer mon Talent Passport' }).click();
    await candidate
      .getByLabel('Votre présentation', { exact: true })
      .fill('PRÉSENTATION CONFIDENTIELLE du candidat');
    await candidate
      .getByLabel('Vos compétences')
      .fill('Angular\nAnalyse de données\nCOMPÉTENCE CONFIDENTIELLE');
    await candidate.getByRole('button', { name: 'Ajouter un projet', exact: true }).click();
    await candidate.getByLabel('Titre du projet 1', { exact: true }).fill(projectTitle);
    await candidate
      .getByLabel('Contexte du projet 1', { exact: true })
      .fill('Suivre les activités d’une association.');
    await candidate
      .getByLabel('Ma contribution au projet 1', { exact: true })
      .fill('CONTRIBUTION INITIALE : création des composants et des graphiques.');
    await candidate
      .getByLabel('Résultat du projet 1', { exact: true })
      .fill('Une lecture plus simple des activités.');
    const firstProject = candidate.locator('.passport-project-editor').first();
    await firstProject.getByRole('checkbox', { name: 'Angular', exact: true }).check();
    await firstProject
      .getByRole('checkbox', { name: 'COMPÉTENCE CONFIDENTIELLE', exact: true })
      .check();
    await candidate
      .getByRole('button', { name: 'Ajouter un lien au projet 1', exact: true })
      .click();
    await candidate
      .getByLabel('Libellé du lien 1, projet 1', { exact: true })
      .fill('Exemple de réalisation');
    await candidate
      .getByLabel('URL du lien 1, projet 1', { exact: true })
      .fill('https://example.org/project');
    await candidate.getByRole('button', { name: 'Ajouter un projet', exact: true }).click();
    await candidate.getByLabel('Titre du projet 2', { exact: true }).fill('PROJET CONFIDENTIEL');
    await candidate
      .getByLabel('Contexte du projet 2', { exact: true })
      .fill('Contexte confidentiel');
    await candidate
      .getByLabel('Ma contribution au projet 2', { exact: true })
      .fill('Contribution confidentielle');
    await candidate.getByRole('button', { name: 'Enregistrer mon Passport privé' }).click();
    await expect(candidate.locator('tf-talent-passport')).toContainText('Version privée 1');
    await expect(candidate.locator('tf-talent-passport')).toContainText('PROJET CONFIDENTIEL');

    const cvResponse = await candidate.request.post('/api/candidate/documents', {
      headers,
      multipart: {
        file: {
          name: 'CV-passport.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from(
            '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
          ),
        },
      },
    });
    expect(cvResponse.ok()).toBe(true);
    await login(manager, 'manager@atlas.test');
    const job = await (
      await manager.request.post('/api/jobs', {
        headers,
        data: {
          title: 'Poste Passport ' + id,
          location: 'Casablanca',
          description: 'Exemple fictif pour le Passport.',
        },
      })
    ).json();
    expect(
      (
        await manager.request.patch(`/api/jobs/${job.id}`, {
          headers,
          data: { state: 'Published', version: 1 },
        })
      ).ok(),
    ).toBe(true);
    await candidate.goto('/careers/atlas');
    await candidate.getByLabel('Rechercher les offres').fill(job.title);
    await candidate
      .locator('.job-card')
      .filter({ hasText: job.title })
      .getByRole('button', { name: 'Postuler' })
      .click();
    const picker = candidate.locator('tf-passport-picker');
    await picker
      .getByRole('checkbox', { name: 'Joindre des éléments de mon Talent Passport' })
      .check();
    await picker.getByRole('checkbox', { name: 'Angular', exact: true }).check();
    await picker.getByRole('checkbox', { name: projectTitle, exact: true }).check();
    await picker.locator('summary').click();
    await expect(picker.locator('tf-passport-content')).not.toContainText('CONFIDENTIEL');
    await picker.getByRole('checkbox', { name: 'J’ai vérifié les éléments' }).check();
    await candidate.getByRole('button', { name: 'Envoyer ma candidature' }).click();
    await expect(candidate.getByRole('dialog')).toHaveCount(0);
    const records = await (
      await manager.request.get('/api/lists/applications?q=' + encodeURIComponent(email))
    ).json();
    const application = records.items[0];
    await manager.goto('/applications?q=' + encodeURIComponent(email));
    await manager
      .locator('tbody tr')
      .filter({ hasText: email })
      .getByRole('button', { name: /Ouvrir/ })
      .click();
    await manager.getByRole('button', { name: 'Talent Passport', exact: true }).click();
    const shared = manager.locator('tf-application-passport');
    await expect(shared).toContainText('Version partagée 1');
    await expect(shared).toContainText('CONTRIBUTION INITIALE');
    await expect(shared).not.toContainText('CONFIDENTIEL');
    const snapshot1 = (
      await (await manager.request.get(`/api/applications/${application.id}/passport`)).json()
    ).latest;
    expect(JSON.stringify(snapshot1)).not.toContain('CONFIDENTIEL');
    await manager.getByRole('button', { name: 'Decision Room', exact: true }).click();
    await manager.getByLabel('Critères d’évaluation').fill('Angular');
    await manager
      .locator('.member-picker')
      .getByRole('checkbox', { name: 'Responsable Atlas Digital', exact: true })
      .check();
    await manager.getByRole('button', { name: 'Ouvrir la Decision Room' }).click();
    await manager.getByLabel('Niveau — Angular').selectOption({ label: '3 · Niveau attendu' });
    await manager
      .getByLabel('Preuve — Angular')
      .fill('Le candidat a expliqué le découpage de son projet.');
    await manager
      .getByLabel('Projet du Passport — Angular')
      .selectOption({ label: projectTitle + ' · version partagée 1' });
    await manager
      .getByLabel('Votre synthèse')
      .fill('La réalisation fournit un exemple à approfondir ensemble.');
    await manager.getByLabel('Votre recommandation').selectOption('Advance');
    await manager.getByRole('button', { name: 'Remettre mon avis définitif' }).click();
    await expect(manager.locator('.criterion-comparison')).toContainText('version partagée 1');

    await candidate.goto('/candidate');
    await candidate.getByRole('button', { name: 'Modifier mon Passport' }).click();
    await candidate
      .getByLabel('Ma contribution au projet 1', { exact: true })
      .fill('CONTRIBUTION ACTUALISÉE : tests et documentation du projet.');
    await candidate.getByRole('button', { name: 'Enregistrer mon Passport privé' }).click();
    await expect(candidate.locator('tf-talent-passport')).toContainText('Version privée 2');
    await manager.getByRole('button', { name: 'Talent Passport', exact: true }).click();
    await shared.getByRole('button', { name: 'Actualiser les versions' }).click();
    await expect(shared).toContainText('CONTRIBUTION INITIALE');
    await expect(shared).not.toContainText('CONTRIBUTION ACTUALISÉE');
    await candidate
      .locator('tbody tr')
      .filter({ hasText: job.title })
      .getByRole('button', { name: /Voir mon suivi/ })
      .click();
    const own = candidate.locator('tf-application-passport');
    await own.getByRole('button', { name: 'Partager une nouvelle version' }).click();
    const update = own.locator('tf-passport-picker');
    await update.getByRole('checkbox', { name: 'Joindre des éléments' }).check();
    await update.getByRole('checkbox', { name: 'Angular', exact: true }).check();
    await update.getByRole('checkbox', { name: projectTitle, exact: true }).check();
    await update.getByRole('checkbox', { name: 'J’ai vérifié les éléments' }).check();
    await own.getByRole('button', { name: 'Partager cette version du Passport' }).click();
    await expect(own).toContainText('Version partagée 2');
    await expect(own).not.toContainText('CONFIDENTIEL');
    await shared.getByRole('button', { name: 'Actualiser les versions' }).click();
    await expect(shared).toContainText('CONTRIBUTION ACTUALISÉE');
    await manager.getByRole('button', { name: 'Decision Room', exact: true }).click();
    await manager.getByRole('button', { name: 'Actualiser la salle' }).click();
    const cited = manager.locator('.criterion-comparison .passport-evidence');
    await cited.locator('summary').click();
    await expect(cited).toContainText('version partagée 1');
    await expect(cited).toContainText('CONTRIBUTION INITIALE');
    await expect(cited).not.toContainText('CONTRIBUTION ACTUALISÉE');
    expect(
      (
        await outsider.request.post('/api/auth/login', {
          headers,
          data: { email: 'manager@nova.test', password },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await outsider.request.get(`/api/applications/${application.id}/passport/${snapshot1.id}`)
      ).status(),
    ).toBe(404);
    expect((await manager.request.get('/api/candidate/passport')).status()).toBe(403);

    mkdirSync('../test-results/talent-passport', { recursive: true });
    await manager.screenshot({
      path: '../test-results/talent-passport/decision-evidence-desktop.png',
    });
    await candidate.setViewportSize({ width: 360, height: 800 });
    await own.locator('.shared-passport-stamp').scrollIntoViewIfNeeded();
    await candidate.screenshot({ path: '../test-results/talent-passport/shared-mobile-light.png' });
    expect(
      await candidate.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await candidate.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await candidate.screenshot({ path: '../test-results/talent-passport/shared-mobile-dark.png' });
    await manager.setViewportSize({ width: 360, height: 800 });
    await cited.scrollIntoViewIfNeeded();
    await manager.screenshot({
      path: '../test-results/talent-passport/decision-evidence-mobile.png',
    });
    expect(
      await manager.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    // Another editor saves while this form is open: recovery must show that stored version.
    await candidate.goto('/candidate');
    await candidate.getByRole('button', { name: 'Modifier mon Passport' }).click();
    await candidate
      .getByLabel('Votre présentation', { exact: true })
      .fill('Brouillon local devenu ancien');
    const currentProfile = await (await candidate.request.get('/api/candidate/passport')).json();
    expect(
      (
        await candidate.request.put('/api/candidate/passport', {
          headers,
          data: {
            version: currentProfile.version,
            content: {
              ...currentProfile.content,
              introduction: 'Enregistré depuis un autre onglet',
            },
          },
        })
      ).ok(),
    ).toBe(true);
    await candidate.getByRole('button', { name: 'Enregistrer mon Passport privé' }).click();
    await expect(candidate.locator('tf-talent-passport')).toContainText('Votre Passport a changé');
    await candidate
      .getByRole('button', { name: 'Abandonner ce brouillon et recharger le Passport enregistré' })
      .click();
    await expect(candidate.locator('tf-talent-passport')).toContainText('Version privée 3');
    await candidate.getByRole('button', { name: 'Modifier mon Passport' }).click();
    await expect(candidate.getByLabel('Votre présentation', { exact: true })).toHaveValue(
      'Enregistré depuis un autre onglet',
    );
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
