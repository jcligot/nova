# MIGRATION_PLAN — Refactoring Annumica vers OIDC portable

> Réf. : DAT-ANNUMICA-AUTH-001 v1.0 — Prompt d'ingénierie « Refactoring Annumica
> pour authentification OIDC portable ».
> État : **Tâche 1 / Inventaire** — en attente de validation avant Tâche 2.

---

## 0. Écart structurel observé (point à arbitrer)

Le prompt prescrit `apps/backend/` et `apps/frontend/`. Le dépôt actuel utilise
les workspaces NPM **`backend/`, `frontend/`, `shared/`** (cf.
[package.json](package.json) — `"workspaces": ["shared", "backend", "frontend"]`).

**Décision proposée (à valider) :** garder l'arborescence existante
(`backend/`, `frontend/`) et créer les nouveaux modules sous
[backend/src/auth/](backend/src/auth/) et [frontend/src/auth/](frontend/src/auth/).
Tous les chemins ci-dessous reflètent ce choix. **Si tu préfères migrer vers
`apps/`, signale-le : la liste de fichiers/déplacements est à étendre.**

Autre écart : `docker-compose.yml` est dans [docker/docker-compose.yml](docker/docker-compose.yml),
pas à la racine. Décision proposée : le **garder dans `docker/`** mais ajouter un
shim symbolique `docker-compose.yml` à la racine, **ou** déplacer le fichier vers
la racine. À arbitrer. Le plan ci-dessous suppose le **maintien dans `docker/`**.

---

## 1. Inventaire — fichiers référençant Keycloak

### 1.1 Backend (TypeScript / Node.js / Express)

| Fichier | Référence(s) | Action |
|---|---|---|
| [backend/.env](backend/.env) | `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET` | **Modifier** : remplacer par les variables `OIDC_*` du contrat (cf. T6). |
| [backend/src/middleware/auth.ts](backend/src/middleware/auth.ts) | URL JWKS codée en dur (`${keycloakUrl}/realms/${realm}/protocol/openid-connect/certs`), lecture des rôles via `realm_roles` / `realm_access.roles`, mapping ad-hoc admin/editor/viewer | **Supprimer** (remplacé par le module `backend/src/auth/`). |
| [backend/src/routes/users.ts](backend/src/routes/users.ts) | Appelle l'Admin API Keycloak (`/realms/master/protocol/openid-connect/token`, `/admin/realms/${realm}/users`), couplage fort au fournisseur | **Refactorer** : retirer l'appel à l'Admin API Keycloak (hors contrat OIDC). Conserver `/api/users/me`. La liste `/api/users` ne peut pas être portable via Keycloak Admin API → option recommandée : la supprimer ou la baser sur une table locale `users` (dehors du périmètre auth). À arbitrer. |
| [backend/src/routes/categories.ts](backend/src/routes/categories.ts) | `authenticate`, `authorize('admin')` | **Modifier** : importer `authMiddleware`, `requireRoles` depuis le nouveau module. Les rôles passent à `annumica-admin`, `annumica-editor`, `annumica-user`. |
| [backend/src/routes/entries.ts](backend/src/routes/entries.ts) | idem + `req.user!.id` | **Modifier** : idem + adaptation au type `NormalizedUser`. |
| [backend/src/routes/fields.ts](backend/src/routes/fields.ts) | idem | **Modifier** : idem. |
| [backend/src/index.ts](backend/src/index.ts) | (pas de Keycloak, mais c'est ici que `initOidc()` doit être appelé au démarrage avant `app.listen`) | **Modifier** : `await initOidc()` avant `listen`, refus de démarrer si la config est invalide. |
| [backend/package.json](backend/package.json) | `jsonwebtoken`, `jwks-rsa` | **Modifier** : retirer `jsonwebtoken`, `jwks-rsa`. Ajouter `jose`, `openid-client` (v6+), `vitest`, `@vitest/ui` (dev). |

### 1.2 Frontend (React + Vite)

| Fichier | Référence(s) | Action |
|---|---|---|
| [frontend/.env](frontend/.env) | `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` | **Supprimer** ces variables : la config OIDC frontend passe à `public/config.js` runtime. Conserver uniquement `VITE_API_URL` éventuellement, ou la migrer aussi vers `apiBaseUrl` runtime (recommandé). |
| [frontend/src/lib/keycloak.ts](frontend/src/lib/keycloak.ts) | Instance `keycloak-js` directe | **Supprimer**. |
| [frontend/src/lib/api.ts](frontend/src/lib/api.ts) | `keycloak.token`, `keycloak.updateToken(30)`, `keycloak.login()`, `import.meta.env.VITE_API_URL` | **Supprimer** (remplacé par `frontend/src/auth/api-client.ts`). |
| [frontend/src/contexts/auth-context.tsx](frontend/src/contexts/auth-context.tsx) | `keycloak.init`, `keycloak.tokenParsed`, `realm_access.roles`, mapping rôles ad hoc, **fallback DEV_USER admin sans authentification** (faille de sécurité à éliminer) | **Supprimer** (remplacé par `frontend/src/auth/AuthProvider.tsx` + `useAnnumicaUser`). |
| [frontend/src/vite-env.d.ts](frontend/src/vite-env.d.ts) | Types pour `VITE_KEYCLOAK_*` | **Modifier** : retirer les VITE_KEYCLOAK_*. Les types `window.__ANNUMICA_CONFIG__` sont mis dans `frontend/src/env.d.ts`. |
| [frontend/src/pages/admin-users.tsx](frontend/src/pages/admin-users.tsx) | Texte FR mentionnant « Keycloak » dans la description et l'aide | **Modifier** : libellé neutre (« fournisseur d'identité OIDC »). Si on supprime `/api/users` (cf. ligne backend), retirer la page ou la basculer en lecture vers une source locale. |
| [frontend/src/App.tsx](frontend/src/App.tsx) | Pas de Keycloak direct, mais utilise `AuthProvider` | **Modifier** : envelopper `<App>` avec le nouveau `AuthProvider` ; ajouter route `/forbidden`. |
| [frontend/src/main.tsx](frontend/src/main.tsx) | Ne lit pas `config.js` | **Modifier** : ajouter une assertion d'amorçage qui vérifie `window.__ANNUMICA_CONFIG__` avant rendu. |
| [frontend/index.html](frontend/index.html) | Ne charge pas `config.js` | **Modifier** : ajouter `<script src="/config.js"></script>` **avant** `<script type="module" src="/src/main.tsx"></script>`. |
| [frontend/src/components/layout/sidebar.tsx](frontend/src/components/layout/sidebar.tsx) | `useAuth`, `hasRole` | **Modifier** : importer `useAnnumicaUser`. Renommer rôles : `admin` → `annumica-admin`, etc., **ou** introduire une couche d'alias logique (cf. §3). |
| [frontend/src/pages/directory.tsx](frontend/src/pages/directory.tsx) | `useAuth` | **Modifier** : `useAnnumicaUser`. |
| [frontend/src/pages/entry-detail.tsx](frontend/src/pages/entry-detail.tsx) | `useAuth` | **Modifier** : `useAnnumicaUser`. |
| [frontend/package.json](frontend/package.json) | `keycloak-js@^24.0.0` | **Désinstaller**. Ajouter `react-oidc-context@^3`, `oidc-client-ts@^3`. |

### 1.3 Niveau racine, Docker, infra

| Fichier | Référence(s) | Action |
|---|---|---|
| [.env](.env) (racine) | Toutes les variables `KEYCLOAK_*` et `VITE_KEYCLOAK_*` | **Modifier** : passer à `OIDC_*` côté backend ; la partie frontend disparaît au profit de `public/config.js`. |
| [docker/docker-compose.yml](docker/docker-compose.yml) | Service `keycloak`, env vars `KEYCLOAK_*`, montage `./keycloak/realm-export.json`, références à un realm `annumica` | **Réécrire** intégralement : profils Docker Compose, services `keycloak`+`keycloak-db` sous profil `keycloak`, `authentik-server`+`authentik-worker`+`authentik-postgresql`+`authentik-redis` sous profil `authentik`, `annumica-app` (backend) et `annumica-frontend` toujours actifs. |
| [docker/keycloak/realm-export.json](docker/keycloak/realm-export.json) | Realm `annumica-realm`, mapper `oidc-usermodel-realm-role-mapper` exposant `realm_roles` (non normalisé), rôles `admin`/`editor`/`viewer`, redirect `http://localhost:3002/*` | **Déplacer** vers `auth/keycloak/realm-export.json` **et réécrire** : groupes `annumica-admin/editor/user/readonly`, mapper Group Membership exposant `groups` (claim plat), `full.path = false`, exposé sur access/ID/userinfo, RS256/RSA-2048, `accessTokenLifespan = 300`, `ssoSessionIdleTimeout = 1800`. |
| [package-lock.json](package-lock.json), [frontend/node_modules/.vite/deps/keycloak-js.*](frontend/node_modules/.vite/deps/) | Hits du grep dans `node_modules` | **Régénérer** automatiquement après `npm install`. Aucun changement manuel. |

### 1.4 Fichiers à créer (récap)

#### Backend
- [backend/src/auth/oidc.config.ts](backend/src/auth/oidc.config.ts) — schéma Zod, chargement env.
- [backend/src/auth/oidc.service.ts](backend/src/auth/oidc.service.ts) — Discovery via `openid-client`.
- [backend/src/auth/claims.extractor.ts](backend/src/auth/claims.extractor.ts) — `NormalizedUser`, `extractUser`, `getNestedClaim`.
- [backend/src/auth/jwt.verifier.ts](backend/src/auth/jwt.verifier.ts) — `jose` + `createRemoteJWKSet`.
- [backend/src/auth/middleware.ts](backend/src/auth/middleware.ts) — `authMiddleware` Express.
- [backend/src/auth/rbac.ts](backend/src/auth/rbac.ts) — `requireRoles(...roles)`.
- [backend/src/auth/index.ts](backend/src/auth/index.ts) — exports publics restreints.
- [backend/src/auth/__tests__/claims.extractor.test.ts](backend/src/auth/__tests__/claims.extractor.test.ts)
- [backend/src/auth/__tests__/oidc.config.test.ts](backend/src/auth/__tests__/oidc.config.test.ts)
- [backend/src/auth/__tests__/rbac.test.ts](backend/src/auth/__tests__/rbac.test.ts)
- [backend/vitest.config.ts](backend/vitest.config.ts)
- [backend/src/lib/logger.ts](backend/src/lib/logger.ts) — wrapper minimal (le projet n'a pas encore de logger explicite ; à confirmer).

#### Frontend
- [frontend/public/config.js](frontend/public/config.js)
- [frontend/src/env.d.ts](frontend/src/env.d.ts) — types `window.__ANNUMICA_CONFIG__` (remplace `vite-env.d.ts` enrichi).
- [frontend/src/auth/runtime-config.ts](frontend/src/auth/runtime-config.ts)
- [frontend/src/auth/AuthProvider.tsx](frontend/src/auth/AuthProvider.tsx)
- [frontend/src/auth/useAnnumicaUser.ts](frontend/src/auth/useAnnumicaUser.ts)
- [frontend/src/auth/ProtectedRoute.tsx](frontend/src/auth/ProtectedRoute.tsx)
- [frontend/src/auth/api-client.ts](frontend/src/auth/api-client.ts)
- [frontend/src/auth/getNestedClaim.ts](frontend/src/auth/getNestedClaim.ts) — helper partagé (option : factoriser dans `shared/`).

#### Configurations IdP versionnées
- [auth/README.md](auth/README.md)
- [auth/keycloak/realm-export.json](auth/keycloak/realm-export.json)
- [auth/keycloak/README.md](auth/keycloak/README.md)
- [auth/authentik/blueprints/annumica.yaml](auth/authentik/blueprints/annumica.yaml)
- [auth/authentik/README.md](auth/authentik/README.md)

#### Déploiement
- [deploy/env.keycloak.example](deploy/env.keycloak.example)
- [deploy/env.authentik.example](deploy/env.authentik.example)
- [deploy/env.external.example](deploy/env.external.example)
- [deploy/config.keycloak.js](deploy/config.keycloak.js)
- [deploy/config.authentik.js](deploy/config.authentik.js)
- [deploy/config.external.js](deploy/config.external.js)

#### Documentation
- [README.md](README.md) — inexistant à ce jour à la racine, à créer.
- [docs/AUTH.md](docs/AUTH.md)
- [CHANGELOG.md](CHANGELOG.md) — inexistant, à créer.

#### Tests e2e
- [tests/e2e/auth.spec.ts](tests/e2e/auth.spec.ts)
- [tests/e2e/playwright.config.ts](tests/e2e/playwright.config.ts)
- [tests/e2e/package.json](tests/e2e/package.json) (workspace dédié, à valider).

### 1.5 Fichiers à supprimer (récap)

- [frontend/src/lib/keycloak.ts](frontend/src/lib/keycloak.ts)
- [frontend/src/contexts/auth-context.tsx](frontend/src/contexts/auth-context.tsx)
- [frontend/src/lib/api.ts](frontend/src/lib/api.ts) (remplacé par `frontend/src/auth/api-client.ts` + extraction des fonctions métier vers `frontend/src/lib/api-resources.ts` ; à arbitrer : on peut aussi se contenter de réécrire `api.ts` en l'amincissant).
- [backend/src/middleware/auth.ts](backend/src/middleware/auth.ts) (remplacé par `backend/src/auth/middleware.ts` + `rbac.ts`).
- [docker/keycloak/realm-export.json](docker/keycloak/realm-export.json) (déplacé vers `auth/keycloak/`).

---

## 2. Dépendances NPM impactées

### 2.1 À retirer

| Workspace | Paquet | Motif |
|---|---|---|
| `frontend/` | `keycloak-js@^24.0.0` | Spécifique Keycloak — remplacé par `react-oidc-context` + `oidc-client-ts`. |
| `backend/` | `jsonwebtoken@^9.0.2` | Remplacé par `jose` (vérification RS256 + JWKS unifiée). |
| `backend/` | `@types/jsonwebtoken` | Conséquence. |
| `backend/` | `jwks-rsa@^3.1.0` | Remplacé par `createRemoteJWKSet` de `jose`. |

### 2.2 À ajouter

| Workspace | Paquet | Version cible | Motif |
|---|---|---|---|
| `frontend/` | `react-oidc-context` | `^3.2.0` | Provider React OIDC générique. |
| `frontend/` | `oidc-client-ts` | `^3.0.0` | Client OIDC sous-jacent (PKCE S256, refresh, silent renew). |
| `backend/` | `jose` | `^5.6.0` | JWT + JWKS distant. |
| `backend/` | `openid-client` | `^6.0.0` | Discovery dynamique OIDC. |
| `backend/` (dev) | `vitest` | `^2.0.0` | Tests unitaires demandés. |
| `backend/` (dev) | `@vitest/coverage-v8` | `^2.0.0` | Couverture (optionnel). |
| `backend/` (dev) | `supertest` | `^7.0.0` | Test du middleware Express. |
| Racine (dev) | `@playwright/test` | `^1.45.0` | Tests e2e Tâche 8. |
| Racine (dev) | `prettier`, `eslint`, `@typescript-eslint/*` | dernières stables | Le prompt impose lint sans warning ; aucun de ces outils n'est aujourd'hui présent. **À valider** : configuration ESLint à introduire ou hors périmètre de cette refonte ? |

### 2.3 Dépendances déjà présentes que l'on conserve

- `zod@^3.23.0` (backend) — OK, utilisé pour `oidc.config.ts`.
- `dotenv@^16.4.5` (backend) — OK, chargement env.
- `cors@^2.8.5`, `express@^4.19.0` — OK.

---

## 3. Stratégie de nommage des rôles (point d'arbitrage)

Les rôles applicatifs actuels sont `admin` / `editor` / `viewer`. Le prompt
prescrit des **groupes IdP** `annumica-admin` / `annumica-editor` /
`annumica-user` / `annumica-readonly`.

Trois options :

1. **Renommage strict** : remplacer partout `admin` → `annumica-admin`, etc.
   Plus propre, mais touche [shared/src/types/users.ts](shared/src/types/users.ts) (`UserRole`)
   et toutes les vues utilisant `hasRole('admin')`. Nouveau rôle `annumica-readonly`
   à mapper (probablement = ancien `viewer`).
2. **Couche d'alias** : conserver les rôles métier actuels et introduire dans
   `frontend/src/auth/` + `backend/src/auth/` une table de correspondance
   `annumica-admin → admin`, etc. Fragile (deux sources de vérité).
3. **Rôles génériques** : passer le code à des constantes neutres `ROLES.ADMIN`
   exposées dans `shared/`, dont la valeur est `annumica-admin`. C'est l'option
   la plus saine.

**Recommandation : option 3.** À valider avant T2/T3.

---

## 4. Points à confirmer avant de lancer la Tâche 2

1. **Arborescence** : on garde `backend/` + `frontend/` (et non `apps/backend/` + `apps/frontend/`) ? ✔︎ proposé par défaut.
2. **`docker-compose.yml`** : reste dans `docker/` ou remonte à la racine du dépôt ?
3. **`/api/users` (admin Keycloak)** : suppression définitive (acceptable, hors contrat OIDC), ou reconstruction à partir d'une table locale `users` peuplée à la première connexion ?
4. **Renommage des rôles** : option 3 (constantes `ROLES.*` dans `shared/` valant `annumica-admin/...`) — OK ?
5. **ESLint/Prettier** : à introduire dans cette refonte (charte du prompt) ou via une PR séparée ? Sans config existante, « pas de warning lint » est trivialement vérifié — on ajoute donc une base ESLint minimale ?
6. **Logger backend** : aucun logger dédié aujourd'hui (`console.log` dans `backend/src/index.ts`). On ajoute un wrapper `backend/src/lib/logger.ts` (ex. `pino`) pour respecter la contrainte « pas de `console.log` en prod » dans le module `auth/` ? Si oui, j'inclus `pino` dans la liste de §2.2.
7. **Workspace e2e** : `tests/e2e/` en workspace npm dédié, OK ?
8. **Compatibilité React** : `frontend/package.json` est aujourd'hui en **React 18.2** (le prompt mentionne « React 19 » dans le contexte). On reste sur React 18 (les libs OIDC choisies sont compatibles 18 **et** 19) ?

---

## 5. Séquencement de l'exécution post-validation

Une fois ce document validé, l'ordre d'attaque sera :

1. **T2 Backend** — module `auth/`, tests Vitest, branchement dans
   `backend/src/index.ts`, suppression de `middleware/auth.ts`,
   migration des routes.
2. **T3 Frontend** — module `auth/`, `public/config.js`, retrait de `keycloak-js`,
   adaptation de `App.tsx`, des pages et de la sidebar, suppression de
   `lib/keycloak.ts`, `lib/api.ts`, `contexts/auth-context.tsx`.
3. **T4 IdP** — `auth/keycloak/realm-export.json` réécrit + `auth/authentik/blueprints/annumica.yaml`.
4. **T5 Docker Compose** — profils `keycloak` / `authentik`, montage volumes,
   suppression du service Keycloak monolithique actuel.
5. **T6 Fichiers d'environnement** — `deploy/`.
6. **T7 Documentation** — `README.md`, `docs/AUTH.md`, `CHANGELOG.md`.
7. **T8 Tests e2e Playwright** — couverture Keycloak ↔ Authentik.

Validation intermédiaire demandée après T2, T3, T4 (cf. méthode de travail §2 du prompt).

---

## 6. Vérifications finales prévues

À la fin du refactoring, je lance :

- `grep -r "keycloak\|Keycloak\|KEYCLOAK" backend/src frontend/src shared/src` (hors `auth/` neutre & messages d'erreur génériques) → doit ne rien trouver dans la logique métier.
- `grep -r "protocol/openid-connect\|application/o/\|realm_access\|/realms/" backend/src frontend/src` → doit ne rien trouver.
- `grep "keycloak-js" frontend/package.json` → vide.
- `npm run build` backend + frontend → succès.
- `npx vitest run` backend → vert.
- `docker compose --profile keycloak up` puis `--profile authentik up` → login fonctionnel sans recompilation.

---

**=> En attente de validation des points §0 et §4.** Les tâches 2 à 8 ne seront
exécutées qu'après ton OK explicite (ou ajustements demandés).
