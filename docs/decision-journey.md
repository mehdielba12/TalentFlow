# Decision Room et Candidate Journey

21 octobre 2026. Première version fonctionnelle, ajoutée au travail local existant.

## Decision Room

Depuis **Candidatures → Ouvrir → Decision Room**, un recruteur définit de 1 à 8
critères propres au dossier/poste et sélectionne de 1 à 8 recruteurs ou responsables
actifs de son entreprise. Les critères et la commission sont figés dès le premier
brouillon enregistré.

Chaque membre prépare son avis : niveau 0 (non observé) à 4 par critère, preuves,
synthèse et recommandation. Un avis remis est définitif. Chaque personne voit son
propre brouillon ; les autres avis sont absents de la réponse API jusqu’à la remise
de tous les membres. Les lecteurs voient la commission et sa progression, puis les
avis remis quand la discussion est ouverte.

La comparaison présente les faits par critère, sans classement automatique. Un
écart d’au moins deux points est signalé pour discussion. Un responsable peut
conclure « Poursuivre », « Approfondir » ou « Ne pas poursuivre », avec un motif et
une relecture explicite. La conclusion est conservée dans l’historique interne.
Elle ne change pas implicitement le pipeline et ne publie aucun retour au candidat.

Un responsable peut remplacer un évaluateur qui n’a pas remis son avis : un motif
et une confirmation sont demandés, son brouillon est effacé, les avis déjà remis
sont conservés. Cette opération ne permet jamais de remplacer un avis remis.

Les critères sont définis par dossier dans cette version ; il n’y a pas encore de
bibliothèque de modèles partagés entre les offres.

## Candidate Journey

Depuis l’onglet **Candidate Journey**, l’équipe publie une prochaine étape avec
des consignes, la personne attendue (équipe ou candidat) et une échéance future.
Un aperçu et une relecture précèdent la publication. Le candidat voit uniquement
ces informations publiées et les messages déjà partagés dans son journal.

Le candidat peut déclarer une tâche qui lui appartient terminée. Le relais passe
alors à l’équipe. La publication et la déclaration de fin sont conservées dans le
journal ; publier une nouvelle étape réinitialise la confirmation de l’étape en
cours. Les parcours clos restent consultables, sans nouvel engagement ni action.

La section **Parcours à accompagner**, sur Candidatures, affiche les échéances
dépassées et les étapes terminées par les candidats, pour l’entreprise entière,
indépendamment des filtres de la liste. Elle est paginée par dix. Un bouton ouvre
directement le suivi concerné. Elle s’actualise au retour d’un dossier et dispose
d’une actualisation manuelle ; la déclaration d’un candidat ne déclenche pas de
notification push staff dans cette version.

Toutes les échéances sont stockées en UTC, affichées dans le fuseau du navigateur
et inscrites au journal dans le fuseau de l’entreprise. Une échéance dépassée est
indiquée sans fabriquer de nouveau délai. Les notifications par email respectent
les préférences du candidat et invitent à consulter le suivi, sans copier les notes.

## Données et contrôles

Migration additive `schema11.sql` : `decision_rooms`, `decision_reviews`,
`candidate_journey`. Les tables suivent la suppression du dossier par cascade,
y compris la rétention et la suppression du compte candidat.

Les accès partent de la session : entreprise pour les recruteurs, propriété du
dossier pour les candidats. Les mutations sont sérialisées par verrou du dossier
et contrôlées par version. Les critères, preuves et conclusions internes ne sont
jamais sélectionnés dans les endpoints candidat.

Les trois nouveaux composants sont chargés à la demande : salle, suivi candidat
et liste des suivis. Les styles utilisent les tokens existants et les deux thèmes.

## Vérification

- Backend : `DecisionJourneyTests` couvre le scellement, les brouillons, les preuves,
  l’immutabilité, le remplacement, les droits HTTP, l’isolation, la concurrence par
  version, le relais candidat et la suppression par rétention.
- Frontend : `decision-journey.spec.ts` (Vitest) couvre les réponses tardives d’un
  ancien dossier, le changement d’entreprise et les actions sur parcours clos.
- Navigateur : `e2e/decision-journey.spec.ts` suit une candidature fictive avec trois
  sessions indépendantes et vérifie le rendu à 360 px, en clair et en sombre.
- Captures de cette exécution : `test-results/decision-journey/` (non suivies par Git).

Les résultats finaux de validation sont consignés dans `STATUS.md`. Aucun commit,
push ou déploiement public ne fait partie de cette étape.
