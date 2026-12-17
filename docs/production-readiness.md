# Préparation production — finalisation du 21 octobre 2026

Ce document décrit une configuration et une recette à exécuter par l’opérateur.
Il ne revendique ni validation de fournisseurs réels, ni déploiement public.
Les tests locaux utilisent des données fictives et, pour les calendriers, des transports simulés.

## Configuration vérifiable

1. Créer une `.env.production` protégée à partir de l’exemple. Remplacer les valeurs de démonstration.
2. Copier `deploy/monitoring/alertmanager.production.yml.example` vers le fichier ignoré
   `deploy/monitoring/alertmanager.production.yml`. Configurer le serveur SMTP, l’expéditeur et
   le destinataire réel. Conserver TLS et le chemin du fichier de secret.
3. Créer `deploy/secrets/alert_smtp_password`, également ignoré. Restreindre l’accès à ces
   fichiers au compte d’exploitation ; ne pas les déposer dans les artefacts CI.
4. Configurer un dépôt Restic S3 distant HTTPS, son mot de passe et ses accès. Les conserver
   hors de l’hôte sauvegardé, de façon à pouvoir restaurer même si cet hôte disparaît.
5. Depuis la racine : `node scripts/check-production.mjs .env.production`.
   Cette commande vérifie la cohérence statique sans afficher les secrets ni contacter les fournisseurs.
6. Vérifier le modèle Compose sans le lancer :

```powershell
docker compose --env-file .env.production -f docker-compose.production.yml -f docker-compose.production-ops.yml --profile operations config --quiet
```

Le fichier supplémentaire ajoute les sauvegardes, Prometheus et Alertmanager au même projet,
avec le même volume de clés que l’API. Aucun port de monitoring n’est publié. Il faut inclure
cet overlay et son profil dans la commande de lancement choisie par l’opérateur.
La configuration de développement vers Mailpit reste distincte.

La syntaxe du fichier réel peut être vérifiée sans démarrer le service ni envoyer de message :

```powershell
docker compose --env-file .env.production -f docker-compose.production.yml -f docker-compose.production-ops.yml --profile operations run --rm --no-deps --entrypoint /bin/amtool alertmanager check-config /etc/alertmanager/alertmanager.yml
```

## Checklist de recette externe — à renseigner avec preuves

| Contrôle | Preuve attendue | État dans cette session |
|---|---|---|
| Domaine, DNS, HTTPS et renouvellement | URL, certificat et contrôle de renouvellement | Non validé publiquement |
| Emails d’activation et de récupération | Réception réelle, délivrabilité et réponse après panne | Non validé chez un fournisseur externe |
| Alertes opérationnelles | Réception d’une alerte simulée puis de sa résolution | Configuration statique seulement |
| OAuth Google / Microsoft | Connexion réelle, rotation/révocation, modification et suppression d’un événement de test | Contrats locaux seulement |
| Antivirus et stockage | Dépôt propre, rejet EICAR, panne fermée, lecture et suppression | À refaire sur l’hôte cible |
| Sauvegarde distante | Snapshot chiffré planifié et alerte de retard | Aucun dépôt distant validé ici |
| Restauration hors machine | Base, objets et clés restaurés ; empreintes et ouverture vérifiées | À exécuter sur une machine distincte |
| Charge et reprise | Objectifs de latence, volume, RPO/RTO et responsable définis | À définir sur l’infrastructure cible |
| Accès et secrets | Comptes minimaux, contrôle des fichiers, rotation et récupération | À valider par l’opérateur |

Un contrôle statique réussi ne valide ni la réception des messages ni la restauration distante.
Consigner date, révision exacte, environnement, résultat et lien vers la preuve pour chaque ligne.

## Migration et reprise

Les migrations 13 et 14 sont additives et s’appliquent après les douze migrations existantes.
Ne modifier aucune migration déjà appliquée. Sauvegarder base, objets et clés avant la livraison.
La migration 13 estime les anciens objets S3 sans taille enregistrée à 5 Mo chacun, par prudence.
Les nouveaux dépôts enregistrent leur taille exacte. Aucun fichier existant n’est effacé par le quota.

Les migrations sont exécutées sous verrou à l’initialisation. Une image connaissant seulement
douze migrations refuse une base déjà passée à quatorze : le retour arrière exige une image
compatible ou la restauration complète d’une sauvegarde vérifiée. Ne pas supprimer les tables
à la main. La restauration suit `docs/restore.md` et doit aussi tenir compte des suppressions
externes déjà effectuées et des emails déjà transmis.

## Calendriers après purge

Une purge, une suppression de compte ou une déconnexion du calendrier capture d’abord les
identifiants des événements à effacer. La file ne contient ni nom de candidat, ni notes, ni CV.
Elle conserve un jeton chiffré avec le protecteur utilisateur/fournisseur existant, uniquement
pour permettre la suppression après disparition de la connexion.

Le worker considère une réponse 404/410 comme une suppression réussie, réessaie les erreurs
avec backoff et s’arrête après huit échecs. Les secrets résiduels expirent après sept jours et
sont effacés dès le succès. Les tâches terminées sont retirées après trente jours. Une tâche
non résolue reste visible dans Services et dans la métrique des échecs calendrier. Reconnecter
le fournisseur si nécessaire puis relancer depuis le compte responsable de la même entreprise.
En cas de compte supprimé et de jeton révoqué, une intervention dans le calendrier externe
peut être nécessaire : l’application ne peut pas supprimer un événement sans accès valide.

## Limites explicites

- Une instance API reste le déploiement supporté pour SignalR ; Redis n’est pas un backplane.
- Les événements métier et lignes de relance sont dédupliqués transactionnellement. SMTP
  reste un transport « au moins une fois » : un crash après acceptation SMTP mais avant commit
  peut provoquer une nouvelle livraison. Un Message-ID stable aide les destinataires à la reconnaître,
  sans promettre une déduplication universelle des boîtes email.
- La disponibilité `/api/health` vérifie PostgreSQL ; elle ne certifie pas tous les fournisseurs.
- Les sauvegardes ont leur propre rétention. L’effacement applicatif n’efface pas immédiatement
  toutes les sauvegardes historiques ; encadrer restauration et durée de conservation.
