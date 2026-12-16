# Tests end-to-end Annumica

Tests Playwright qui valident le contrat OIDC d'Annumica contre une
instance **Keycloak** locale provisionnée par Docker Compose. Le code
applicatif reste portable à tout IdP OIDC conformant — la suite e2e ne
teste qu'avec Keycloak parce que c'est le profil supporté par le projet.

---

## Pré-requis

- Docker + Docker Compose v2 (`docker compose ...`).
- Node.js 20+.
- Ports libres : `3001`, `4001`, `5432`, `8080`.
- Sur CI Linux : aucun pré-requis additionnel ; les images Docker sont
  tirées automatiquement.

> Le harnais ne fonctionne pas sans Docker accessible — c'est le seul
> moyen de garantir que la pile applicative testée est exactement la
> même que celle livrée.

## Installation

```bash
cd tests/e2e
npm install
npx playwright install --with-deps chromium
```

## Exécution

```bash
# Suite complète
npm test

# Idem (alias explicite)
npm run test:keycloak

# Rapport HTML après échec
npm run report
```

Le project Playwright `keycloak` a un `globalSetup` qui :

1. Copie [`deploy/env.keycloak.example`](../../deploy/env.keycloak.example) vers `docker/.env`.
2. Copie [`deploy/config.keycloak.js`](../../deploy/config.keycloak.js) vers `frontend/public/config.js`.
3. Lance `docker compose --profile keycloak up -d --build`.
4. Attend la disponibilité du backend (`/api/health`) ET de l'IdP
   (Discovery `.well-known/openid-configuration`).

Après le run, `globalTeardown` exécute `docker compose --profile keycloak down --volumes --remove-orphans` pour repartir d'un état propre.

## Structure

```
tests/e2e/
├── package.json
├── tsconfig.json
├── playwright.config.ts        project keycloak
├── specs/
│   └── auth.spec.ts            spec d'auth (4 tests)
└── support/
    ├── stack.ts                start/stop docker compose + healthchecks
    ├── global-setup-keycloak.ts
    ├── global-teardown.ts
    └── login.ts                helper de remplissage du formulaire Keycloak
```

## Spec

Quatre tests :

| # | Test | Vérifie |
|---|---|---|
| 1 | `admin can reach the admin pages` | Login `admin/admin`, sidebar → *Catégories* visible, page `/admin/categories` rendue |
| 2 | `readonly is denied access to the admin pages` | Login `readonly/readonly`, `/admin/categories` redirige vers `/forbidden` |
| 3 | `the API exposes the normalised user shape on /api/users/me` | Réponse `200 OK` avec `username` et `roles` contenant `annumica-admin` |
| 4 | `issuer signs tokens with RS256` | Discovery contient `RS256`, JWKS contient ≥ 1 clé |

## Limites connues

- Les tests utilisent les utilisateurs de dev provisionnés par
  [`auth/keycloak/realm-export.json`](../../auth/keycloak/realm-export.json)
  (`admin`, `editor`, `user`, `readonly` avec mot de passe = identifiant).
