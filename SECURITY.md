# Sécurité

Ne publiez jamais de CV réels, données de candidature, cookies, mots de passe,
clés de chiffrement, sauvegardes ou journaux contenant des données personnelles.
Les exemples de configuration sont des modèles à compléter, pas des secrets utilisables.

Pour signaler une vulnérabilité, utilisez « Report a vulnerability » dans l’onglet
Security du dépôt GitHub si le propriétaire a activé le signalement privé.
Sinon, demandez un canal privé au propriétaire sans publier de preuve contenant
des données sensibles dans une issue publique. Aucun canal privé distant n’a été
configuré ou vérifié par cette préparation locale.

## Contrôles avant publication

Voir [la procédure GitHub](docs/github-readiness.md). Le contrôle
`node scripts/check-publication.mjs` examine les fichiers suivis et les nouveaux
fichiers non ignorés. Il bloque les artefacts privés connus, les fichiers de plus
de 10 Mio et les copies des secrets locaux reconnaissables. Ce contrôle ciblé
ne remplace ni un scanner de secrets ni une revue des images et documents.

La CI utilise Gitleaks, avec sortie masquée, sur les fichiers publiables et
l’historique complet. Elle ne téléverse pas les traces navigateur, dumps et
rapports bruts de tests. Le scanner et les audits de dépendances ont des limites :
leur réussite ne prouve pas l’absence de toute vulnérabilité.

En cas de secret exposé : révoquer ou remplacer le secret auprès du fournisseur,
puis traiter l’historique avec l’accord du propriétaire. Supprimer la valeur du
dernier fichier ou ajouter une règle `.gitignore` ne nettoie pas les commits passés.
Ne pas masquer un vrai secret par une exception globale du scanner.

## Exploitation

Utiliser TLS, des secrets distincts par environnement, les permissions minimales,
le stockage documentaire privé et les procédures de restauration testées.
Les emails, OAuth, alertes et sauvegardes distantes restent soumis à la recette
décrite dans [production-readiness.md](docs/production-readiness.md).
Ne jamais activer les données de démonstration en production.
