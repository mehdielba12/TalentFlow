# Architecture

TalentFlow est une application ASP.NET Core unique, organisée par fonctionnalité, avec une interface Angular et une base PostgreSQL.

```
backend/
  Features/         une fonctionnalité par dossier : routes, règles et SQL
  Infrastructure/   base de données, stockage, limites de débit, sécurité
  schema*.sql       migrations, appliquées dans l'ordre au démarrage
frontend/src/app/
  pages/            écrans, chargés à la demande
  core/             session, stores (Signals) et accès à l'API
  ui/               composants partagés
tests/              tests xUnit et contrats des fournisseurs de calendrier
deploy/             nginx, sauvegarde, supervision, serveur
```

## Rôles et isolation

Quatre rôles : candidat, lecteur, recruteur et responsable. L'entreprise vient de la session authentifiée ; aucun client ne peut la choisir. Un candidat n'accède qu'à ses propres dossiers, et les évaluations internes ne figurent jamais dans les réponses qui lui sont destinées.

## Données

- **Concurrence** : chaque dossier porte une version. Une modification fondée sur une version dépassée est refusée (409) et l'interface propose de recharger.
- **Entretiens** : une contrainte d'exclusion PostgreSQL empêche deux entretiens simultanés pour un même évaluateur, même si deux requêtes arrivent en même temps.
- **Migrations** : immuables et vérifiées par empreinte. Une version de l'application refuse une base plus récente qu'elle.
- **Listes** : toutes paginées, 50 éléments au maximum par page. Les filtres sont conservés dans l'URL.
- **Export CSV** : lu en flux depuis un instantané de la base, limité à 50 000 lignes, avec les formules de tableur neutralisées.

## Documents

Les CV sont limités au format PDF et analysés par ClamAV avant d'être acceptés ; si l'antivirus est indisponible, le dépôt est refusé. Les fichiers sont privés et stockés sur un service compatible S3. Leur empreinte SHA-256 est vérifiée lors des sauvegardes.

## Emails

Un email est écrit dans la même transaction que l'action qui le déclenche, puis envoyé par une tâche de fond avec reprises. La livraison est « au moins une fois » : après une panne, un message peut être reçu deux fois.

## Temps réel

SignalR annonce seulement quelle ressource a changé, sans donnée de candidat ; chaque navigateur recharge ensuite ce qu'il a le droit de voir. Une seule instance de l'API est prise en charge pour cette fonction.

## Interface

Les stores Angular (Signals) portent chacun leur état. Une réponse demandée sous une ancienne session ou une autre entreprise est ignorée. Le thème clair ou sombre, la navigation au clavier et la réduction des animations sont pris en charge. Le build échoue au-delà de 458 ko de code initial.

## Limites connues

- Le temps réel fonctionne avec une seule instance de l'API.
- Le profil `core` n'accepte pas les CV, faute d'antivirus ; utiliser le profil `full`.
- `/api/health` vérifie PostgreSQL, pas les fournisseurs externes.
