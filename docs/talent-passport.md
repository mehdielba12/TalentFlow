# Talent Passport

21 octobre 2026. Première version locale, sur la base existante Decision Room et Candidate Journey.

## Parcours

1. **Mon espace candidat → Talent Passport** : présentation, compétences et projets.
   Chaque projet décrit le contexte, la contribution personnelle et le résultat ou
   l’apprentissage ; il peut porter des liens vers des exemples de réalisation.
2. Enregistrer conserve le Passport **privé**. Aucun recruteur n’a accès à ce profil
   vivant et aucun contenu n’est partagé par défaut.
3. Pendant une candidature, « Joindre des éléments de mon Talent Passport » permet
   de choisir séparément la présentation, les compétences et les projets. L’aperçu
   montre le contenu exact retenu. La relecture est à refaire après chaque changement
   de sélection. Le CV seul reste possible.
4. L’envoi crée la candidature et sa première copie datée dans la même transaction.
   Une version privée périmée ou une sélection invalide annule l’ensemble de l’envoi.
5. Le candidat retrouve la copie dans **Voir mon suivi** ; le recruteur dans
   **Dossier → Talent Passport**. Le reste du profil privé n’est jamais envoyé aux
   endpoints de consultation du dossier.
6. Le candidat peut modifier son Passport privé et partager explicitement une
   nouvelle version dans un parcours ouvert. Les copies précédentes restent
   consultables et aucune modification privée ne les réécrit.
7. Dans **Decision Room**, chaque critère peut citer un projet d’une copie partagée.
   La référence conserve l’identifiant de la copie et du projet. Un nouveau partage
   n’actualise pas silencieusement l’avis déjà enregistré. Les versions citées sont
   chargées même quand elles ne sont plus les dernières.

Les compétences restent des déclarations du candidat. Le système ne certifie pas
les projets, ne calcule aucun classement et ne remplace pas la justification du
recruteur. Les règles de confidentialité des avis scellés de la Decision Room
restent les mêmes, y compris pour les références de projets.

## Périmètre de cette version

- 20 compétences (60 caractères chacune), 12 projets et 3 liens par projet.
- Présentation de 1 000 caractères ; contexte de 1 000, contribution de 1 500 et
  résultat de 1 000 caractères par projet.
- Les tags d’un projet partagé sont limités aux compétences expressément choisies.
- Preuves sous forme d’exemples rédigés et de liens HTTP/HTTPS. Les fichiers PDF
  passent par la gestion de documents existante ; il n’y a pas de nouvel upload
  ni de copie d’un site externe dans le Passport. Les URL ne sont pas chargées par
  le serveur et les liens s’ouvrent dans un autre onglet sans accès à l’onglet source.
- La copie fige les textes et les URL du Passport ; le contenu des sites externes
  peut évoluer. Une copie datée n’est pas une vérification de ces sites.
- Au maximum 50 versions partagées par candidature. La liste de versions ne charge
  que les métadonnées, avec le contenu de la dernière copie ; les autres sont
  consultées à la demande.
- Pas de lien public ni de moteur de recherche de profils privés.

## Données et cohérence

Migration additive **schema12.sql** : `candidate_passports` pour le profil privé,
`passport_snapshots` pour les copies par candidature. Un trigger interdit leur
réécriture. Les mutations du profil et les partages utilisent des versions
optimistes ; le partage verrouille le dossier et lit le profil sous verrou partagé.
Deux partages concurrents avec la même version attendue ne créent pas deux copies.

Les références dans les évaluations sont validées côté serveur : la copie doit
appartenir à la candidature et le projet doit faire partie du contenu partagé.
Il est impossible d’y lier un projet privé non partagé ou la copie d’un autre dossier.

Les copies suivent la suppression du dossier et sa rétention. Le Passport privé
reste réutilisable après la purge d’une candidature ; supprimer le compte candidat
efface également son Passport privé et toutes ses candidatures avec leurs copies.

## Vérification

- `TalentPassportTests` : 13 cas backend couvrant sélection, confidentialité,
  immutabilité, référence datée, liens, concurrence, atomicité de la candidature,
  propriété, rôles HTTP, rétention et suppression du compte.
- `talent-passport.spec.ts` (Vitest) : consentement explicite, aperçu limité à la
  sélection, absence de boucle de chargement et isolation des comptes/dossiers.
- `e2e/talent-passport.spec.ts` : création dans l’interface, candidature avec partage,
  citation en commission, modification privée, partage d’une nouvelle version,
  conservation du projet cité et refus d’accès d’une autre entreprise.
- Captures locales : `test-results/talent-passport/`, à 360 px, clair/sombre.

Résultats de validation datés dans `STATUS.md`. Aucun commit, push ou déploiement
public ne fait partie de cette livraison locale.
