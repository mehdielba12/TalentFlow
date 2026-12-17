# TalentFlow frontend

Angular 21. La référence du projet est [docs/STATUS.md](../docs/STATUS.md).

- `npm ci` : installation reproductible.
- `npm test` : tests Vitest via le builder Angular.
- `npm run build` : build de production avec routes lazy.
- `npm run e2e` : Playwright contre l’application démarrée.
- `npm run lint:tokens` : refuse toute couleur hexadécimale hors `src/styles/tokens.css` (exécuté en CI).

Voir STATUS pour les variables d’URL, le navigateur Docker et le profil full requis.

## Identité visuelle

- **Tokens** (`src/styles/tokens.css`) : seule source des couleurs, élévations (`--elev-0` à `--elev-4`), perspectives (`--perspective-near`, `--perspective-far`), durées (`--dur-*`) et courbes (`--ease-*`). Clair et sombre via `light-dark()`, piloté par `data-theme`.
- **Points de rupture** : 520, 768, 1100 et 1440 px uniquement.
- **Profondeur** (`src/styles/depth.css`, `src/app/ui/depth.ts`) :
  - _Scène_ : `<tf-scene variant="careers | auth | company">` sur les pages publiques et d’authentification.
  - _Relief_ : directive `tfTilt` (inclinaison de 4° max à la souris), `<tf-plinth>`, classe `.depth-card`, kanban et graphiques en épaisseur.
  - _Plat_ : élévations seulement, aucune rotation (tableaux, formulaires, administration).
- **Logo** : `<tf-logo>` (cube isométrique, point lime), `[animated]` sur la connexion.
- **Mouvement réduit** : une seule règle globale dans `base.css` ; plus d’inclinaison, de parallaxe ni de flottement, seulement des fondus courts.
