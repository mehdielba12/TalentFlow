# Préparation GitHub — 28 octobre 2026

## Périmètre

Nettoyage ciblé des fichiers publiables, des dépendances et de la CI. Les modules
Talent Passport, Decision Room et Candidate Journey ne sont pas réécrits.
Les modifications déjà présentes dans l’espace de travail sont conservées.
Aucun commit, push, changement d’historique ou déploiement n’est effectué.

Les répertoires `output/` et `tmp/` contiennent notamment des documents personnels :
ils sont exclus de Git et conservés sur le disque. Les configurations locales,
variantes `.env`, clés, exports de base et résultats de tests sont également exclus.
Les deux modèles `.env.example` et `.env.production.example` restent publiables.
Les quatre modèles VS Code Angular déjà suivis ont été relus et conservés ;
le serveur MCP utilise désormais le CLI installé localement, sans téléchargement
automatique d’une nouvelle version avec `npx -y`.

Les contextes Docker excluent également les clés et configurations locales usuelles.
La CI dispose de permissions GitHub en lecture, de délais maximaux et d’un
contrôle des secrets. Elle conserve les résumés dans les logs et ne publie plus
l’ensemble des traces et résultats bruts susceptibles de contenir des cookies,
documents ou identifiants de test.

## Blocage confirmé dans l’historique

Gitleaks 8.30.1 signale une ancienne valeur `DEMO_PASSWORD` dans `.env.example`,
commit `a80178b64511b30e1783dcffe3b0da292550888f`, ligne 2.
Sa valeur est volontairement absente de ce document et des sorties de contrôle.
Elle diffère du mot de passe actuellement présent dans le `.env` local.

Avant publication, le propriétaire doit vérifier que cette ancienne valeur n’est
plus utilisée ailleurs et la remplacer dans tout environnement concerné.
Il faut ensuite choisir une suppression ciblée dans l’historique ou une publication
depuis un nouvel historique propre. Une réécriture nécessite de coordonner les
branches, tags et clones existants et peut imposer un push forcé : aucune de ces
opérations n’est exécutée automatiquement. Il ne suffit pas de supprimer le fichier
ou d’ajouter une exception au scanner. La CI complète restera bloquée par son
contrôle de l’historique jusqu’au traitement de ce point.

## Commandes locales

```powershell
node --test scripts/check-publication.test.mjs
node scripts/check-publication.mjs
# Choisir un nouveau dossier à chaque scan ; aucune copie de .env ou output/.
node scripts/check-publication.mjs --snapshot tmp/publication-review
gitleaks dir tmp/publication-review --redact --no-banner
gitleaks git . --redact --no-banner
dotnet list tests/TalentFlow.Tests/TalentFlow.Tests.csproj package --vulnerable --include-transitive
```

Dans `frontend/` : `npm ci`, `npm audit --audit-level=low`, `npm test`,
`npm run lint:tokens`, `npm run build`.
Gitleaks est un outil MIT gratuit ; la CI emploie son CLI officiel et vérifie le
SHA-256 de l’archive à version fixée. Aucune action nécessitant une licence payante
Gitleaks n’est utilisée. Le binaire local téléchargé et les rapports masqués restent
dans des dossiers ignorés. Les scans locaux consultent les références Git présentes
sur la machine ; la CI récupère l’historique disponible avec `fetch-depth: 0`.

## Revue finale par le propriétaire

- Traiter le secret historique, puis obtenir un scan complet sans alerte.
- Relire `git diff`, `git diff --cached` et les nouveaux fichiers avant le commit.
  Cette préparation ne place aucun fichier dans l’index.
- Vérifier visuellement les captures sous `docs/screenshots/` : uniquement des
  comptes fictifs, aucune donnée réelle, aucune session ni information personnelle.
- Choisir la visibilité du dépôt et une licence si une diffusion libre est souhaitée.
- Activer le signalement privé, les alertes de dépendances et, selon les options
  disponibles pour le dépôt, la protection contre les secrets et la protection de branche.
- Exécuter la CI distante après autorisation de publication, puis la recette des
  services externes avant tout déploiement public. Aucun succès distant n’est revendiqué.

## Résultats exécutés le 28 octobre 2026

| Contrôle | Résultat local |
|---|---|
| Fichiers publiables et copies des secrets locaux | Aucune anomalie détectée |
| Gitleaks sur les fichiers publiables | 0 alerte |
| Gitleaks sur l’historique disponible | 1 alerte : ancienne valeur de démonstration ci-dessus |
| Tests du contrôle de publication | 3 réussis |
| Tests de configuration production sans service externe | 2 réussis |
| Audit npm après corrections compatibles | 0 vulnérabilité, contre 8 avant correction, dont 4 élevées |
| Installation depuis le lockfile | `npm ci --ignore-scripts` réussi ; avertissement peer Angular/listr2, sans échec |
| Tests frontend | 45 réussis, 12 fichiers |
| Build Angular production | Réussi, bundle initial 446,04 ko |
| Contrôle des tokens de design | Réussi |
| Compilation backend et projet de tests Release | Réussie, 0 avertissement, 0 erreur |
| Tests backend sans infrastructure | 28 réussis |
| Audit NuGet incluant les dépendances transitives | Aucun package vulnérable signalé par les sources actuelles |
| Syntaxe YAML du workflow | Analysée et formatée par Prettier |
| `git diff --check` | Aucune erreur de whitespace |

Docker n’a pas fourni de moteur Linux accessible pendant cette session. Les tests
backend avec PostgreSQL/Redis/S3, les contrats Docker et la recette navigateur ne
sont donc pas revalidés ici. Les anciens résultats du 21 octobre ne sont pas
présentés comme des exécutions du 28 octobre. La CI GitHub n’a pas été exécutée.
Les scans de sécurité ne constituent pas une validation de mise en production.

Le dossier `docs/` a disparu pendant la session. Sur confirmation du propriétaire,
il a été restauré depuis la copie de contrôle locale prise avant cette disparition,
avec comparaison octet par octet des fichiers restaurés. Les suppressions déjà
présentes avant cette session restent conservées.
