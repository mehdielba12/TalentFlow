# Le journal de candidature

TalentFlow accompagne le candidat avec un parcours visuel et des échanges utiles :
les étapes atteintes portent leur date réelle, les étapes possibles ne constituent
pas une promesse de recrutement. Les refus et retraits sont affichés comme une fin
de parcours.

## Démonstration

1. Ouvrir un dossier depuis **Candidatures** avec un compte recruteur ou responsable.
2. Dans **Journal partagé avec le candidat**, écrire un message et enregistrer un
   brouillon. Un lecteur peut consulter le journal mais ne peut pas le modifier.
3. Modifier le brouillon si besoin, puis **Relire avant publication**, cocher la
   validation et **Publier pour le candidat**. Le texte publié est conservé ; une
   correction se fait par un nouveau message.
4. Se connecter avec le candidat, ouvrir **Voir mon suivi**. La timeline et les
   messages publiés sont visibles. Les brouillons, notes internes et évaluations
   d’entretien ne sont jamais retournés par l’API candidat.
5. Pour une préparation, sélectionner un entretien à venir et son format :
   visioconférence, téléphone ou sur place. Écrire ce que le candidat doit préparer.
   Le nom de l’interviewer, le lieu et les heures viennent du planning réel et
   suivent les modifications. Une annulation reste explicitement visible.
6. Après **Recrutée** ou **Refusée**, rédiger un feedback final distinct de
   l’évaluation interne, puis le relire et le publier comme un autre message.

Préparer les profils fictifs :

```powershell
node scripts/seed-demo.mjs
node scripts/seed-journal.mjs
```

Salma illustre l’accueil, Youssef la préparation et Ines le feedback final.
Les scripts conservent les comptes existants et évitent les doublons de messages.

## Règles et vérification

La migration immuable 7 ajoute `candidate_journal`. Les brouillons ont leur propre
version ; l’écriture et la publication verrouillent le dossier et vérifient le
périmètre d’entreprise. Une publication concurrente ne crée qu’une notification.
La publication revalide le statut du dossier et la disponibilité de l’entretien.
Un retrait bloque les nouveaux échanges ; un entretien annulé ou passé ne peut
plus recevoir une nouvelle préparation.

Le candidat est identifié par son compte propriétaire, pas par une adresse email
fournie dans la requête. Les messages sont affichés comme du texte, jamais du HTML.
Le mail de publication invite à consulter le journal sans copier le texte personnel
dans une boîte externe et respecte la préférence des mises à jour. La notification
dans l’application reste disponible. La suppression d’un dossier, par effacement
du compte ou rétention, supprime aussi son journal par cascade SQL. Les limites des
copies externes et anciennes sauvegardes décrites dans `extensions-v3.md` restent
applicables.

```powershell
node scripts/verify-journal.mjs
./scripts/browser-tests.ps1
```

La suite API couvre 40 contrôles : confidentialité, rôles, isolation, validation,
versions, publication unique, notifications, préférences, préparation et planning,
feedback final et effacement. Ses fixtures UUID sont supprimées à la fin.
Le parcours Playwright candidat/recruteur vérifie le brouillon invisible, la
validation avant publication, le message reçu, la préparation, l’annulation,
le feedback final et la largeur mobile. Les autres parcours restent vérifiés.
