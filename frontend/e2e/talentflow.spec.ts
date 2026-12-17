import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
const password =
  process.env.DEMO_PASSWORD ||
  readFileSync('../.env', 'utf8')
    .split(/\r?\n/)
    .find((x) => x.startsWith('DEMO_PASSWORD='))!
    .slice(14);
const mail = process.env.MAILPIT_URL || 'http://host.docker.internal:8025';
const pdf = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);
async function idle(page: Page) {
  await expect(page.locator('.loading')).toHaveCount(0);
}
async function login(page: Page, email: string, pwd = password) {
  await page.goto('/login');
  await idle(page);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(pwd);
  await page.getByRole('button', { name: 'Se connecter →', exact: true }).click();
  await expect(page).toHaveURL(/\/(dashboard|candidate)(?:\?.*)?$/);
  await idle(page);
}
async function emailToken(page: Page, email: string, route: string) {
  for (let i = 0; i < 40; i++) {
    const list = await (await page.request.get(mail + '/api/v1/messages')).json();
    for (const item of list.messages.filter((m: any) =>
      m.To.some((x: any) => x.Address === email),
    )) {
      const msg = await (await page.request.get(mail + '/api/v1/message/' + item.ID)).json();
      const found = msg.Text.match(new RegExp(route + '\\?token=([A-Fa-f0-9]+)'));
      if (found) return found[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error('Confirmation email missing');
}
test('candidate registration, PDF application, recruiter pipeline and candidate follow-up', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = randomUUID().slice(0, 8),
    email = `browser-${id}@example.test`,
    name = 'Browser candidate ' + id,
    pwd = 'Browser-' + randomUUID();
  await page.goto('/register');
  await idle(page);
  await page.getByLabel('Nom complet').fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Créer mon compte →', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Consultez votre email' })).toBeVisible();
  const token = await emailToken(page, email, 'verify-email');
  await page.goto('/verify-email?token=' + token);
  await idle(page);
  await page.getByLabel('Mot de passe', { exact: true }).fill(pwd);
  await page.getByLabel('Confirmer le mot de passe').fill(pwd);
  await page.getByRole('button', { name: 'Activer mon compte' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, email, pwd);
  await page
    .getByLabel('Ajouter un CV PDF')
    .setInputFiles({ name: 'CV-browser.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.getByRole('link', { name: '↓ CV-browser.pdf' })).toBeVisible();
  await page.getByRole('button', { name: 'Découvrir les offres' }).click();
  await expect(page).toHaveURL(/\/careers(?:\?.*)?$/);
  await page.getByLabel('Rechercher les offres').fill('Développeur Full Stack');
  const card = page.locator('.job-card').filter({ hasText: 'Développeur Full Stack' });
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Postuler' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Votre message').fill('Candidature navigateur fictive');
  await page.getByRole('button', { name: 'Envoyer ma candidature' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'bien été reçue' })).toBeVisible();
  await page.getByRole('button', { name: 'Mon espace candidat' }).click();
  await expect(
    page.locator('tbody tr').filter({ hasText: 'Développeur Full Stack' }),
  ).toBeVisible();
  await page.reload();
  await idle(page);
  await expect(page.getByRole('heading', { name: 'Mon espace candidat' })).toBeVisible();
  const recruiterContext = await browser.newContext(),
    recruiter = await recruiterContext.newPage();
  await login(recruiter, 'recruiter@atlas.test');
  await recruiter
    .locator('.sidebar')
    .getByRole('button', { name: 'Candidatures', exact: false })
    .click();
  await recruiter.getByLabel('Rechercher', { exact: true }).fill(email);
  await recruiter.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await idle(recruiter);
  await expect(recruiter.locator('tbody tr')).toHaveCount(1);
  await expect(recruiter.locator('tbody tr')).toContainText(email);
  await recruiter.getByRole('button', { name: 'Ouvrir' }).click();
  const downloadPromise = recruiter.waitForEvent('download');
  await recruiter.getByRole('link', { name: /Télécharger/ }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('CV-browser.pdf');
  await recruiter.getByRole('button', { name: 'Candidate Journey', exact: true }).click();
  await recruiter
    .getByLabel('Texte destiné au candidat')
    .fill('Bonjour, votre projet nous intéresse.');
  await recruiter.getByRole('button', { name: 'Enregistrer le brouillon', exact: true }).click();
  const journalCard = recruiter
    .locator('.journal-card')
    .filter({ hasText: 'Bonjour, votre projet nous intéresse.' });
  await expect(journalCard).toContainText('BROUILLON PRIVÉ');
  await page.getByRole('button', { name: 'Voir mon suivi' }).click();
  await expect(page.getByRole('dialog')).not.toContainText('Bonjour, votre projet nous intéresse.');
  await page.keyboard.press('Escape');
  await journalCard.getByRole('button', { name: 'Relire avant publication' }).click();
  await expect(
    journalCard.getByRole('button', { name: 'Publier pour le candidat' }),
  ).toBeDisabled();
  await journalCard.getByLabel('J’ai relu ce message').check();
  await journalCard.getByRole('button', { name: 'Publier pour le candidat' }).click();
  await expect(journalCard).toContainText('PARTAGÉ');
  await recruiter.getByRole('button', { name: 'Dossier', exact: true }).click();
  await recruiter.getByLabel('Note interne').fill('Confidential recruiter note');
  await recruiter.getByRole('button', { name: 'Confirmer l’étape' }).click();
  await idle(recruiter);
  await expect(recruiter.getByRole('dialog').locator('.badge')).toHaveText('Présélectionnée');
  await recruiter.getByRole('button', { name: 'Confirmer l’étape' }).click();
  await idle(recruiter);
  await expect(recruiter.getByRole('dialog').locator('.badge')).toHaveText('Entretien');
  await recruiter.getByRole('button', { name: 'Fermer', exact: true }).click();
  await recruiter.getByRole('button', { name: 'Entretiens', exact: false }).click();
  await recruiter.locator('summary').filter({ hasText: 'Planifier un entretien' }).click();
  await recruiter
    .getByRole('combobox', { name: /^Candidature/ })
    .selectOption({ label: name + ' — Développeur Full Stack .NET / Angular' });
  await recruiter.getByRole('combobox', { name: /^Interviewer/ }).selectOption({ label: 'Responsable Atlas Digital' });
  const starts = new Date(Date.now() + (60 + (parseInt(id, 16) % 1000)) * 86400000);
  await recruiter.getByLabel('Début', { exact: true }).fill(starts.toISOString().slice(0, 16));
  await recruiter
    .getByLabel('Fin', { exact: true })
    .fill(new Date(+starts + 3600000).toISOString().slice(0, 16));
  await recruiter.getByLabel('Lieu ou lien de visioconférence').fill('Browser video meeting');
  await recruiter.getByRole('button', { name: 'Planifier l’entretien', exact: true }).click();
  await idle(recruiter);
  await recruiter.getByLabel('Rechercher', { exact: true }).fill(name);
  await recruiter.getByRole('button', { name: 'Rechercher', exact: true }).click();
  const meeting = recruiter.locator('.interview-row').filter({ hasText: name });
  await expect(meeting).toContainText('Browser video meeting');
  await recruiter
    .locator('.sidebar')
    .getByRole('button', { name: 'Candidatures', exact: false })
    .click();
  await recruiter.getByLabel('Rechercher', { exact: true }).fill(email);
  await recruiter.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await idle(recruiter);
  await expect(recruiter.locator('tbody tr')).toHaveCount(1);
  await expect(recruiter.locator('tbody tr')).toContainText(email);
  await recruiter.getByRole('button', { name: 'Ouvrir' }).click();
  await recruiter.getByRole('button', { name: 'Candidate Journey', exact: true }).click();
  await recruiter.getByLabel('Type de message').selectOption('Preparation');
  await recruiter.getByLabel('Entretien à préparer').selectOption({ index: 1 });
  await recruiter
    .getByLabel('Ce que le candidat doit préparer')
    .fill('Préparez une présentation de cinq minutes.');
  await recruiter.getByRole('button', { name: 'Enregistrer le brouillon', exact: true }).click();
  const preparationCard = recruiter
    .locator('.journal-card')
    .filter({ hasText: 'Préparez une présentation de cinq minutes.' });
  await preparationCard.getByRole('button', { name: 'Relire avant publication' }).click();
  await preparationCard.getByLabel('J’ai relu ce message').check();
  await preparationCard.getByRole('button', { name: 'Publier pour le candidat' }).click();
  await expect(preparationCard).toContainText('PARTAGÉ');
  await page.getByRole('button', { name: 'Actualiser', exact: false }).click();
  await idle(page);
  await page.getByRole('button', { name: 'Voir mon suivi' }).click();
  await expect(page.getByRole('dialog')).toContainText('Votre prochaine rencontre');
  await expect(page.getByRole('dialog')).toContainText(
    'Préparez une présentation de cinq minutes.',
  );
  await expect(page.getByRole('dialog')).toContainText('Visioconférence');
  await page.keyboard.press('Escape');
  await recruiter.getByRole('button', { name: 'Fermer', exact: true }).click();
  await recruiter.getByRole('button', { name: 'Entretiens', exact: false }).click();
  await meeting.getByRole('button', { name: 'Modifier', exact: true }).click();
  const edit = recruiter
    .locator('.panel')
    .filter({ has: recruiter.getByRole('heading', { name: 'Modifier l’entretien de ' + name }) });
  await edit.getByLabel('Lieu', { exact: true }).fill('Updated browser meeting');
  await edit.getByRole('button', { name: 'Enregistrer l’entretien' }).click();
  await idle(recruiter);
  await expect(meeting).toContainText('Updated browser meeting');
  await meeting.getByRole('button', { name: 'Annuler', exact: true }).click();
  await idle(recruiter);
  await expect(meeting).toContainText('Annulé');
  await recruiter
    .locator('.sidebar')
    .getByRole('button', { name: 'Candidatures', exact: false })
    .click();
  await recruiter.getByLabel('Rechercher', { exact: true }).fill(email);
  await recruiter.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await idle(recruiter);
  await expect(recruiter.locator('tbody tr')).toHaveCount(1);
  await expect(recruiter.locator('tbody tr')).toContainText(email);
  await recruiter.getByRole('button', { name: 'Ouvrir' }).click();
  await recruiter.getByRole('button', { name: 'Confirmer l’étape' }).click();
  await idle(recruiter);
  await recruiter.getByRole('button', { name: 'Confirmer l’étape' }).click();
  await idle(recruiter);
  await recruiter.getByRole('button', { name: 'Candidate Journey', exact: true }).click();
  await recruiter.getByLabel('Type de message').selectOption('Feedback');
  await recruiter
    .getByLabel('Texte destiné au candidat')
    .fill('Merci pour vos exemples concrets. Bienvenue dans l’équipe !');
  await recruiter.getByRole('button', { name: 'Enregistrer le brouillon', exact: true }).click();
  const finalCard = recruiter
    .locator('.journal-card')
    .filter({ hasText: 'Bienvenue dans l’équipe' });
  await finalCard.getByRole('button', { name: 'Relire avant publication' }).click();
  await finalCard.getByLabel('J’ai relu ce message').check();
  await finalCard.getByRole('button', { name: 'Publier pour le candidat' }).click();
  await expect(finalCard).toContainText('PARTAGÉ');
  await recruiterContext.close();
  await page.getByRole('button', { name: 'Actualiser' }).click();
  await idle(page);
  await expect(page.locator('tbody tr').filter({ hasText: 'Recrutée' })).toBeVisible();
  await expect(page.locator('.interview-row')).toContainText('Annulé');
  await page.getByRole('button', { name: 'Voir mon suivi' }).click();
  await expect(page.getByRole('dialog')).toContainText('Présélectionnée');
  await expect(page.getByRole('dialog')).not.toContainText('Confidential recruiter note');
  await expect(page.getByRole('dialog')).toContainText('Bonjour, votre projet nous intéresse.');
  await expect(page.getByRole('dialog')).toContainText('Bienvenue dans l’équipe');
  await expect(page.getByRole('dialog')).toContainText('Entretien annulé');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});
test('manager edits an offer and opens team management using real routes', async ({ page }) => {
  await login(page, 'manager@atlas.test');
  await page.getByRole('button', { name: 'Offres d’emploi' }).click();
  await expect(page).toHaveURL(/\/jobs(?:\?.*)?$/);
  const title = 'Browser draft ' + randomUUID().slice(0, 8);
  await page.getByRole('button', { name: '+ Créer une offre' }).click();
  await page.getByLabel('Intitulé du poste').fill(title);
  await page.getByLabel('Localisation').fill('Rabat');
  await page.getByLabel('Description', { exact: true }).fill('Fictitious browser acceptance offer');
  await page.getByRole('button', { name: 'Enregistrer l’offre' }).click();
  await idle(page);
  let card = page.locator('.job-card').filter({ hasText: title });
  await card.getByRole('button', { name: 'Modifier' }).click();
  await page.getByLabel('Intitulé du poste').fill(title + ' edited');
  await page.getByRole('button', { name: 'Enregistrer l’offre' }).click();
  await idle(page);
  await expect(card.getByRole('heading')).toHaveText(title + ' edited');
  await page.getByRole('button', { name: 'Équipe & notifications' }).click();
  await expect(page).toHaveURL(/\/users(?:\?.*)?$/);
  await expect(page.getByRole('heading', { name: 'Membres de l’équipe' })).toBeVisible();
  await page.reload();
  await idle(page);
  await expect(page.locator('tbody').first()).toContainText('manager@atlas.test');
});
test('anonymous private URL redirects and mobile viewer retains logout and read-only access', async ({
  page,
}) => {
  await page.goto('/applications');
  await expect(page).toHaveURL(/\/login$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'viewer@atlas.test');
  await page.getByRole('button', { name: 'Offres d’emploi' }).click();
  await expect(page.getByRole('button', { name: '+ Créer une offre' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Équipe & notifications' })).toHaveCount(0);
  await page.goto('/users');
  await expect(page).toHaveURL(/\/dashboard$/);
  await idle(page);
  await expect(page.getByRole('button', { name: 'Se déconnecter', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Se déconnecter', exact: true }).click();
  await expect(page).toHaveURL(/\/careers(?:\?.*)?$/);
  await idle(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
});

test('manager reviews reports, availability, preferences and service status', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await login(page, 'manager@atlas.test');
  await page.locator('.sidebar').getByRole('button', { name: 'Rapports', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Rapports', exact: true })).toBeVisible();
  await expect(page.locator('tf-area-chart svg')).toBeVisible();
  await page.getByText('Voir les données', { exact: true }).click();
  await expect(page.locator('details table')).toBeVisible();
  await page.getByRole('button', { name: 'Calendriers', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Calendriers & disponibilités' })).toBeVisible();
  await expect(page.getByText('Configuration OAuth requise')).toHaveCount(2);
  await page.getByRole('button', { name: 'Paramètres', exact: false }).click();
  await expect(page.getByLabel('Nom', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Nom', { exact: true })).toHaveValue('Atlas Digital');
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Services', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'État des services' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sauvegardes chiffrées' })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const viewport of [
  { width: 1366, height: 768 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1920, height: 1080 },
]) {
  test(`all frontend pages fit ${viewport.width}px and retain accessible headings`, async ({
    page,
  }) => {
    test.setTimeout(120000);
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const route of ['careers', 'login', 'register', 'forgot-password']) {
      await page.goto('/' + route);
      await idle(page);
      await expect(page.locator('h1')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        route,
      ).toBeTruthy();
    }
    await login(page, 'manager@atlas.test');
    for (const route of [
      'dashboard',
      'jobs',
      'applications',
      'interviews',
      'users',
      'reports',
      'integrations',
      'notifications',
      'settings',
      'operations',
    ]) {
      await page.goto('/' + route);
      await idle(page);
      await expect(page.locator('h1')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        route,
      ).toBeTruthy();
    }
    await page.goto('/jobs');
    await idle(page);
    await page.getByLabel('État ou rôle').selectOption('Draft');
    await expect(page.getByLabel('État ou rôle')).toContainText('Brouillon');
    await page.getByRole('button', { name: 'Réinitialiser les filtres' }).click();
    await expect(page.getByLabel('État ou rôle')).toHaveValue('');
    await page.reload();
    await idle(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Aller au contenu principal' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('list failure is recoverable and filtered empty state can be reset', async ({ page }) => {
  await login(page, 'manager@atlas.test');
  await page.route('**/api/lists/jobs?*', (route) => route.abort());
  await page.goto('/jobs');
  await expect(page.getByRole('alert')).toContainText('');
  await expect(page.getByRole('button', { name: 'Réessayer', exact: true })).toBeVisible();
  await page.unroute('**/api/lists/jobs?*');
  await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('Rechercher', { exact: true }).fill('no-result-' + randomUUID());
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await expect(page.getByText('Aucune offre à afficher.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Réinitialiser les filtres' }).click();
  await expect(page.locator('.job-card').first()).toBeVisible();
});

test('redesign views, themes and responsive layouts retain recruitment actions', async ({
  page,
}) => {
  test.setTimeout(180000);
  const shots = process.env.REDESIGN_SCREENSHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const fit = async () => {
    await idle(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
  };
  const capture = async (name: string, width: number) => {
    await fit();
    await page.evaluate(() => document.fonts.ready);
    if (shots && [1366, 390].includes(width))
      await page.screenshot({
        path: `${shots}/${name}-${width}-redesign.png`,
        fullPage: name !== 'candidate-journal',
      });
  };
  const contrast = async () => {
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const rgb = (value: string) => {
            const n = (value.match(/[\d.]+/g) || []).map(Number);
            return n.slice(0, 3).map((v) => (value.startsWith('color(') ? v : v / 255));
          };
          const luminance = (c: number[]) =>
            c
              .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
              .reduce((v, n, i) => v + n * [0.2126, 0.7152, 0.0722][i], 0);
          return [...document.querySelectorAll<HTMLElement>('.badge, .primary, .secondary, .muted')]
            .filter(
              (el) =>
                el.getClientRects().length && !el.closest('[inert]') && !el.matches(':disabled'),
            )
            .flatMap((el) => {
              let parent: HTMLElement | null = el,
                bg = '';
              while (parent) {
                bg = getComputedStyle(parent).backgroundColor;
                if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') break;
                parent = parent.parentElement;
              }
              if (!parent) return [];
              const a = luminance(rgb(getComputedStyle(el).color)),
                b = luminance(rgb(bg));
              const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
              return ratio < 4.5
                ? [`${el.textContent?.trim().slice(0, 40)}: ${ratio.toFixed(2)}`]
                : [];
            });
        }),
      )
      .toEqual([]);
  };
  await login(page, 'manager@atlas.test');
  for (const width of [1366, 390, 768, 1920]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto('/dashboard');
    await expect(
      page.getByRole('heading', { name: 'À faire aujourd’hui', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Dernières candidatures', exact: true }),
    ).toBeVisible();
    await capture('dashboard', width);
    await contrast();
    await page.goto('/applications');
    await fit();
    await page.getByRole('button', { name: 'Kanban', exact: true }).click();
    await expect(page.locator('.kanban-column')).toHaveCount(7);
    await expect(page.locator('.kanban-card').first()).toBeVisible();
    await capture('applications-kanban', width);
    await page
      .locator('.kanban-card')
      .first()
      .getByRole('button', { name: 'Ouvrir →', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Fermer', exact: true }).click();
    await page.goto('/interviews');
    await fit();
    await page.getByRole('button', { name: 'Semaine', exact: true }).click();
    await expect(page.locator('.week-label')).toHaveCount(8);
    await fit();
    await page.getByRole('button', { name: 'Semaine suivante →', exact: true }).click();
    await fit();
    await page
      .locator('.sidebar')
      .getByRole('button', { name: 'Voir l’espace candidat', exact: true })
      .click();
    await expect(page.getByLabel('Lieu', { exact: true })).toBeVisible();
    await capture('careers', width);
    await contrast();
  }
  await page.goto('/settings');
  await idle(page);
  await page.getByLabel('Thème', { exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await idle(page);
  await expect(page.getByLabel('Thème', { exact: true })).toHaveValue('dark');
  await page.goto('/applications');
  await fit();
  await page.getByRole('button', { name: 'Kanban', exact: true }).click();
  await fit();
  await contrast();
  for (const route of [
    'dashboard',
    'jobs',
    'interviews',
    'reports',
    'users',
    'notifications',
    'integrations',
    'operations',
    'settings',
  ]) {
    await page.goto('/' + route);
    await fit();
    await contrast();
  }
  await page.goto('/settings');
  await idle(page);
  await page.getByLabel('Thème', { exact: true }).selectOption('system');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  expect(await page.locator('html').evaluate((el) => getComputedStyle(el).colorScheme)).toBe(
    'dark',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Se déconnecter', exact: true }).click();
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto('/careers');
    await expect(
      page.getByRole('button', { name: 'Créer un compte candidat', exact: true }),
    ).toBeVisible();
    await capture('careers', width);
    await contrast();
  }
  await login(page, 'youssef.demo@talentflow.test');
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 1100 : 900 });
    await page.goto('/candidate');
    await idle(page);
    await contrast();
    await page.getByRole('button', { name: 'Voir mon suivi →', exact: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.locator('.journey-steps')).toBeVisible();
    await capture('candidate-journal', width);
    await contrast();
    await page.getByRole('button', { name: 'Fermer', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    expect(
      await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')),
    ).toBeTruthy();
    await page.getByRole('button', { name: 'Fermer', exact: true }).click();
  }
});
