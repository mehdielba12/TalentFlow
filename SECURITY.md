# Sécurité

## Signaler une vulnérabilité

Utilisez « Report a vulnerability » dans l'onglet Security du dépôt. N'ouvrez pas d'issue publique contenant une preuve exploitable ou des données personnelles.

## Mesures en place

- Sessions en cookie `HttpOnly`, révoquées après un changement de mot de passe, de rôle ou une désactivation.
- Mots de passe hachés ; liens d'activation et de réinitialisation à usage unique, dont seule l'empreinte est conservée.
- Limites de débit sur la connexion, l'inscription et l'envoi d'emails.
- Périmètre d'entreprise imposé par le serveur et couvert par des tests d'isolation.
- CV analysés par ClamAV avant acceptation ; stockage privé.
- Jetons de calendrier chiffrés au repos.
- En-têtes de sécurité (CSP, HSTS en production) et HTTPS obligatoire.
- Démo publique en lecture seule, sur une entreprise fictive.

## Contrôles automatiques

La CI recherche les secrets avec Gitleaks dans les fichiers et dans tout l'historique, et vérifie les dépendances npm. `node scripts/check-publication.mjs` bloque les fichiers privés connus (configuration locale, clés, exports de base) avant une publication.

En cas de secret exposé, remplacez-le d'abord auprès du fournisseur : l'effacer du dernier commit ne suffit pas.

## Exploitation

Utilisez des secrets distincts par environnement et n'activez jamais les comptes de démonstration en production. Voir [la mise en production](docs/production.md) et [la restauration](docs/restore.md).
