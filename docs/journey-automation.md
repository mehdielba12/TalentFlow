# Journey Automation & SLA

## Comportement

Chaque prochaine étape publiée conserve son responsable de suivi, son échéance et un numéro
de cycle. La publication suivante démarre un nouveau cycle ; terminer une action candidat
change la version de concurrence, sans changer son cycle.

Le responsable est un Manager/Recruiter actif de la même entreprise. L’auteur de la publication
est proposé par défaut. Les anciennes étapes restent valables sans attribution : les responsables
actifs de l’entreprise reçoivent alors le relais. Le candidat ne reçoit pas les identifiants internes
des responsables, les évaluations scellées ou le Passport privé d’un autre utilisateur.

Les réglages d’entreprise, réservés au Manager, comprennent activation, jours avant/après,
jours ouvrés, plage horaire et dates exclues. L’automatisation est désactivée par défaut.
Un seul rappel avant échéance et un seul signalement de retard sont possibles par cycle.
La fin d’action candidat crée immédiatement son relais vers le responsable, même si les relances
planifiées sont désactivées. Les emails de parcours sont désactivés par défaut pour chaque utilisateur.

Les délais sont des dates ouvrées entières dans le fuseau IANA de l’entreprise, à l’heure de
l’échéance. Ce ne sont pas des durées en heures travaillées. Les envois sont reportés à une
plage ouvrée autorisée ; les heures inexistantes/ambiguës lors d’un changement d’heure sont
résolues explicitement. Les jours fériés ne sont pas importés automatiquement : le Manager renseigne
les dates exclues. L’échéance annoncée reste inchangée et peut apparaître dépassée pendant un week-end.

Le worker examine des lots tournants de 100 dossiers chaque minute. Une reprise après panne
traite les engagements encore pertinents. Si l’échéance est déjà dépassée, le rappel avant échéance
n’est pas envoyé tardivement. Une erreur sur un dossier annule ses effets et n’empêche pas le reste
du lot ; ce dossier est réexaminé ensuite. Un grand volume peut augmenter le délai de traitement.

## Fiabilité et confidentialité

La clé unique `(application_id, cycle, kind)` protège les déclenchements. Événement, notifications
et outbox sont écrits dans la même transaction, sous le verrou du dossier utilisé aussi pour sa
clôture et sa republication. Les emails ont également une unicité par événement et destinataire.
Une course ou une reprise ne crée pas deux relances métier.

Avant envoi, l’outbox revalide cycle courant, dossier ouvert, préférences et accès. Elle annule
les relances devenues obsolètes. Elle recontrôle aussi la plage ouvrée lors d’une reprise SMTP.
Le dossier est verrouillé pendant cet envoi pour sérialiser la clôture avec le début de livraison ;
le timeout SMTP est de quinze secondes. L’historique distingue création et livraison : un événement
créé ne signifie pas qu’un email est arrivé. La limite SMTP « au moins une fois » reste documentée
dans `production-readiness.md`.

Les préférences de parcours couvrent application et email. Côté candidat, la préférence générale
des mises à jour continue aussi de s’appliquer aux emails. Les textes de notification sont génériques.
La suppression du dossier retire ses événements et les emails de parcours correspondants.
Aucun changement de statut, aucune conclusion ou publication de feedback n’est automatisé.

## Interface et API

- Paramètres : configuration de l’entreprise, préférences personnelles, historique paginé.
- Dossier : choix/recherche du responsable et historique de ses déclenchements.
- Candidatures : actions urgentes ou tous les engagements ouverts, pour l’équipe ou pour soi.
- `GET/PUT /api/journey/policy` : lecture staff, modification Manager avec version.
- `GET /api/journey/events?page=1&application=...` : historique staff de l’entreprise, 20 éléments.
- `PUT /api/applications/{id}/journey` : paramètre optionnel `responsibleUserId`.
- `GET /api/applications/journey/attention?page=1&mine=true&urgent=false` : suivi filtré, 10 éléments.
  Le filtre optionnel `responsible=<id>` permet le suivi d’un recruteur de l’entreprise ; `mine=true` privilégie l’utilisateur courant.
- `GET/PUT /api/notifications/preferences` : `journeyInApp`/`journeyEmail` dans les mutations,
  `journey_in_app`/`journey_email` dans la réponse existante.
- `GET /api/candidate/documents/usage` : nombre, octets et limites du compte courant.
- `GET /api/operations/calendar-deletions` et `POST .../{id}/retry` : opérations Manager, entreprise courante.

Les ajustements sont portés par les migrations 13 (stabilisation) et 14 (automatisation).
