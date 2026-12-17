# TalentFlow

Plateforme de recrutement multi-entreprise : ASP.NET Core 10, Angular 21,
PostgreSQL/Dapper, Docker. Offres, candidats, pipeline, entretiens, journal candidat,
documents privés, administration, notifications, rapports et exploitation.

La référence actuelle est [docs/STATUS.md](docs/STATUS.md) : fonctionnalités,
architecture, profils Docker, commandes de test, déploiement et validation datée.

Avant toute publication : [préparation GitHub et blocage historique](docs/github-readiness.md)
et [politique de sécurité](SECURITY.md). Exécuter `node scripts/check-publication.mjs`
pour contrôler les fichiers publiables sans afficher les secrets locaux.

La finalisation ajoute les [relances du Candidate Journey](docs/journey-automation.md),
la reprise des suppressions calendrier et des quotas documentaires. Les limites externes
et la recette à exécuter avant production sont dans [production-readiness.md](docs/production-readiness.md).

## Démarrer

Prérequis : Docker Desktop (Linux), Node.js 24, PowerShell 7 pour les scripts.

```powershell
node scripts/setup.mjs
docker compose --profile core up -d --build
```

Ouvrir http://localhost:4200 ; emails locaux sur http://localhost:8025.
Le profil core démarre rapidement avec PostgreSQL/API/web/Mailpit. Pour les CV et
les tests complets, utiliser le profil full et attendre ClamAV :

```powershell
docker compose -f docker-compose.yml -f docker-compose.full.yml --profile full up -d --build
```

Le mot de passe des comptes fictifs Atlas/Nova est `DEMO_PASSWORD` dans `.env`.
Ne pas publier ce fichier. Aucun seed de démonstration en Production.

## Tester

Dans `frontend/` : `npm ci`, `npm test` (Vitest), `npm run build`, `npm run e2e`
(Playwright, application full et Mailpit démarrés). Sur l’hôte, définir
`TALENTFLOW_URL=http://localhost:4200` et `MAILPIT_URL=http://localhost:8025`.
Le script racine `scripts/browser-tests.ps1` utilise l’image navigateur Docker.

Les commandes xUnit, tests API/concurrence/charge et récupération sont décrites dans
[STATUS.md](docs/STATUS.md). La rétention est configurable, le script de charge local
existe, et le projet contient maintenant **quatorze migrations**, dont la correction P1,
les [Decision Room et Candidate Journey](docs/decision-journey.md) et le
[Talent Passport](docs/talent-passport.md).

[Procédure complète de restauration](docs/restore.md) : DB, clés, objets et SHA-256.
Les résultats locaux ne constituent pas une validation de CI distante ou de
fournisseurs externes. La CI et le déploiement public restent à exécuter à distance.
