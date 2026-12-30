# Graphiques et rapports

## Périmètre

Vue d'ensemble : activité sur 30 jours UTC, répartition des statuts actuels et
entonnoir des étapes atteintes. Les tâches du jour, statistiques, dernières
candidatures et prochaines rencontres sont conservées.

Rapports : tendance sur la période appliquée, entonnoir, statuts, six premiers
postes et durée moyenne des passages terminés. Deux colonnes sur desktop, une sur
mobile. Le tableau de conversion est sous « Voir les données ». Les paramètres
des exports CSV/PDF restent ceux du dernier rapport appliqué avec succès.

## Données de `GET /api/reports`

`GET /api/reports` conserve `summary`, `funnel`, `daily`, `todayInterviews`.

| Champ | Lignes | Convention |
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
