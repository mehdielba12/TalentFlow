# Graphiques recruteur — 20 octobre 2026

## Périmètre

Vue d'ensemble : activité sur 30 jours UTC, répartition des statuts actuels et
entonnoir des étapes atteintes. Les tâches du jour, statistiques, dernières
candidatures et prochaines rencontres sont conservées.

Rapports : tendance sur la période appliquée, entonnoir, statuts, six premiers
postes et durée moyenne des passages terminés. Deux colonnes sur desktop, une sur
mobile. Le tableau de conversion est sous « Voir les données ». Les paramètres
des exports CSV/PDF restent ceux du dernier rapport appliqué avec succès.

## Contrat API additif

`GET /api/reports` conserve `summary`, `funnel`, `daily`, `todayInterviews`.

| Champ JSON ajouté | Lignes | Convention |
|---|---|---|
| `trend` | `day`, `count` | Jours UTC avec candidatures ; le frontend complète les zéros. Sans aucune borne : aujourd'hui et les 29 jours précédents. |
| `statuses` | `status`, `count` | Statut actuel des dossiers de la cohorte filtrée. |
| `jobs` | `job_id`, `title`, `applications`, `hired` | Top 6 par volume, avec départage déterministe par titre et identifiant. |
| `stageDays` | `stage`, `days` | Moyenne arrondie à une décimale des passages ayant une sortie dans `history`. |

Tous les calculs respectent entreprise, poste et dates de dépôt de la candidature.
La borne `to` est exclusive. L'interface transforme la date « Au » en lendemain UTC.
Les événements d'historique ne sont pas tronqués par ces bornes : ils appartiennent
aux dossiers de la cohorte. Les séjours en cours n'ont pas de durée finale et sont
exclus. Les événements simultanés sont ordonnés aussi par leur identifiant.

Les propriétés TypeScript ajoutées sont optionnelles. Aucune migration SQL,
dépendance npm ni augmentation de budget Angular.

## Composants et accessibilité

- `tf-area-chart` : courbe, aire en dégradé, grille, survol, point et ligne de
  lecture, flèches gauche/droite et touches Début/Fin.
- `tf-donut-chart` : total, pourcentages et légende activable au clavier ou clic.
  La sélection souligne un segment sans modifier le total ni les données.
- `tf-bar-list` : valeurs, libellés et détails (dont recrutements par poste).
- `tf-funnel-chart` : largeur proportionnelle, conversion et perte par étape.

Chaque graphique a un descriptif accessible et un tableau alternatif masqué, des
états chargement/vide/erreur, et utilise les variables du thème existant. Les
animations respectent `prefers-reduced-motion`. Les erreurs invitent à utiliser
Actualiser / Appliquer. Une période sans candidature produit une courbe à zéro.

## Fichiers concernés par cette tâche

- `backend/Features/Reports/ReportEndpoints.cs`
- `frontend/src/app/core/models.ts`
- `frontend/src/app/ui/charts.ts` et `charts.spec.ts`
- `frontend/src/styles/charts.css`, import dans `frontend/src/styles.css`
- `frontend/src/app/pages/dashboard.ts` et `dashboard.html`
- `frontend/src/app/pages/reports.ts`
- `tests/TalentFlow.Tests/ReportChartTests.cs`
- `frontend/e2e/charts.spec.ts`, ajout de vérification dans `talentflow.spec.ts`
- Ce document et huit captures dans `docs/screenshots/`.

## Validation locale

| Vérification | Résultat |
|---|---|
| `npm test` | 6 fichiers, 21 tests réussis, dont 7 nouveaux tests graphiques |
| `npm run build` | Réussi, environ 413,85 kB initiaux ; limite inchangée de 458 kB |
| `dotnet build backend/TalentFlow.Api.csproj -c Release` | Réussi, zéro erreur et zéro avertissement |
| xUnit via le SDK Docker et services PostgreSQL/Redis/S3 documentés | 71 réussis, 0 échec, 0 ignoré |
| Playwright ciblé graphiques + scénario manager + thèmes et responsive | 7 réussis |
| `docker compose --profile core up -d --build` | Réussi |
| `node scripts/seed-demo.mjs` | Réussi, trois profils fictifs disponibles |

Les tests navigateur couvrent clavier, légende, absence de débordement horizontal,
tableaux alternatifs, période filtrée, résultat vide, chargement, erreur et export
CSV. Les huit captures ont été inspectées :

| Page | 1366 clair | 1366 sombre | 390 clair | 390 sombre |
|---|---|---|---|---|
| Vue d'ensemble | [Capture](screenshots/dashboard-1366-light-charts.png) | [Capture](screenshots/dashboard-1366-dark-charts.png) | [Capture](screenshots/dashboard-390-light-charts.png) | [Capture](screenshots/dashboard-390-dark-charts.png) |
| Rapports | [Capture](screenshots/reports-1366-light-charts.png) | [Capture](screenshots/reports-1366-dark-charts.png) | [Capture](screenshots/reports-390-light-charts.png) | [Capture](screenshots/reports-390-dark-charts.png) |

## Limites et suites pertinentes

- Validation locale Chromium et suites ciblées ; aucune exécution de CI distante
  ni déploiement public effectué. Pas de commit ni remise à zéro du travail existant.
- Le lancement natif de la suite xUnit a été interrompu après blocage dans la
  fixture de services ; la suite complète a ensuite réussi avec la commande Docker
  du projet. Redis, S3 et ClamAV ont été démarrés pour ces vérifications ; l'API
  conserve son profil core et son fournisseur de stockage initial.
- Les avertissements NU1903 préexistants sur SSH.NET transitif des tests restent
  présents ; aucune modification de dépendances hors périmètre.
- Les démonstrations font progresser les dossiers en quelques secondes : les
  durées arrondies peuvent donc valoir 0,0 jour. Aucune durée fictive n'est ajoutée.
- Le funnel historique n'est pas la répartition actuelle : des dossiers ayant
  atteint une étape peuvent ensuite revenir en arrière. Une conversion historique
  ne doit pas être interprétée comme une probabilité prédictive.
- Une visualisation de charge hebdomadaire dans Entretiens serait utile avec un
  agrégat complet par jour et interviewer. La liste actuelle étant paginée, sommer
  uniquement les lignes chargées serait trompeur : ce graphique n'a pas été ajouté.
- Opérations ne fournit que des compteurs instantanés : un graphique d'évolution
  des files nécessiterait d'abord un historique de mesures. Les compteurs existants
  restent plus utiles qu'un graphique sans série temporelle.
