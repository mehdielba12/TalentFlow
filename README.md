# TalentFlow

[![CI](https://github.com/mehdielba12/TalentFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/mehdielba12/TalentFlow/actions/workflows/ci.yml) ![.NET 10](https://img.shields.io/badge/.NET-10-512BD4?logo=dotnet&logoColor=white) ![Angular 21](https://img.shields.io/badge/Angular-21-DD0031?logo=angular&logoColor=white) ![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

Plateforme de recrutement multi-entreprise : les équipes publient leurs offres, suivent les candidatures et décident ensemble ; les candidats savent toujours où en est leur dossier.

![Page carrières](docs/screenshots/accueil.png)

## Ce que fait TalentFlow

- **Suivi des candidatures** : tableau ou kanban, glisser-déposer, historique complet, recherche et filtres conservés dans l'URL.
- **Decision Room** : chaque évaluateur remet son avis sans voir celui des autres. Les avis se révèlent ensemble, avec leurs preuves, et un responsable conclut par écrit.
- **Talent Passport** : le candidat garde un profil privé et choisit ce qu'il partage pour chaque candidature. La copie partagée est datée et ne change plus.
- **Candidate Journey** : prochaine étape, responsable et échéance visibles par le candidat, avec relances automatiques en option.
- **Entretiens** : planning jour et semaine, détection des conflits, synchronisation Google et Microsoft.
- **Rapports** : entonnoir, tendance, délais par étape, exports CSV et PDF.
- **Temps réel** : les écrans se mettent à jour quand un collègue modifie un dossier (SignalR).
- **Démo publique** : un visiteur explore une entreprise fictive en lecture seule, sans créer de compte.

| Tableau de bord | Pipeline de candidatures |
|---|---|
| [![Tableau de bord](docs/screenshots/tableau-de-bord.png)](docs/screenshots/tableau-de-bord.png) | [![Pipeline](docs/screenshots/pipeline.png)](docs/screenshots/pipeline.png) |
| **Decision Room** : avis indépendants, puis révélés ensemble | **Talent Passport** : ce que le candidat a choisi de partager |
| [![Decision Room](docs/screenshots/decision-room.png)](docs/screenshots/decision-room.png) | [![Talent Passport](docs/screenshots/talent-passport.png)](docs/screenshots/talent-passport.png) |

## Architecture

```mermaid
flowchart LR
  N[Navigateur<br/>Angular 21] -->|HTTPS, WebSocket| W[nginx]
  W --> A[API ASP.NET Core 10<br/>et tâches de fond]
  A --> P[(PostgreSQL 17)]
  A --> R[(Redis<br/>limites et compteurs)]
  A --> S[(Stockage S3<br/>CV et documents)]
  A --> C[ClamAV<br/>analyse des PDF]
  A --> M[SMTP]
  A --> G[Google / Microsoft<br/>calendriers]
```

Quelques choix techniques, détaillés dans [docs/architecture.md](docs/architecture.md) :

- **PostgreSQL comme dernier garde-fou** : transactions, contrôle de version à chaque modification et contrainte d'exclusion contre les entretiens qui se chevauchent.
- **Isolation des entreprises** : le périmètre vient toujours de la session, jamais d'un paramètre envoyé par le navigateur.
- **Emails fiables** : écrits dans la même transaction que l'action, puis envoyés avec reprises.
- **SQL explicite** avec Dapper et des migrations immuables, vérifiées par empreinte au démarrage.

## Démarrer

Prérequis : Docker et Node.js 24.

```bash
node scripts/setup.mjs                          # crée .env avec des secrets aléatoires
docker compose --profile core up -d --build     # PostgreSQL, API, interface, boîte mail locale
```

| Service | Adresse |
|---|---|
| Application | http://localhost:4200 |
| Emails locaux (Mailpit) | http://localhost:8025 |

Comptes de démonstration : `manager@atlas.test` et `manager@nova.test`, avec le mot de passe `DEMO_PASSWORD` du fichier `.env`.

Le dépôt de CV demande l'antivirus et le stockage du profil complet :

```bash
docker compose -f docker-compose.yml -f docker-compose.full.yml --profile full up -d --build
```

## Tester

```bash
dotnet test tests/TalentFlow.Tests -c Release   # PostgreSQL, Redis et S3 réels, démarrés par Testcontainers
cd frontend && npm ci
npm test                                        # tests unitaires (Vitest)
npm run build                                   # build de production, budget de taille contrôlé
npm run e2e                                     # parcours navigateur (Playwright), profil complet démarré
```

La CI exécute ces tests, puis des contrôles de concurrence, de charge, de sauvegarde et de restauration, et recherche les secrets dans tout l'historique avec Gitleaks.

## Documentation

| Sujet | Document |
|---|---|
| Architecture et choix techniques | [architecture.md](docs/architecture.md) |
| Decision Room et Candidate Journey | [decision-journey.md](docs/decision-journey.md) |
| Talent Passport | [talent-passport.md](docs/talent-passport.md) |
| Relances et délais | [journey-automation.md](docs/journey-automation.md) |
| Journal de candidature | [candidate-journal.md](docs/candidate-journal.md) |
| Graphiques et rapports | [charts.md](docs/charts.md) |
| Mise en production | [production.md](docs/production.md) |
| Sauvegarde et restauration | [restore.md](docs/restore.md) |
| Sécurité | [SECURITY.md](SECURITY.md) |
