# Authentification — contrat OIDC d'Annumica

Ce document est la **référence opérationnelle** de l'authentification dans
Annumica. Il décrit le contrat OIDC, le flow de bout en bout, la
configuration Keycloak, la liste des tests de validation post-bascule et
la procédure pour migrer vers un IdP externe.

---

## 1. Principes

1. **Discovery dynamique uniquement.** Le code applicatif (backend ET
   frontend) n'embarque AUCUNE URL d'endpoint OIDC. Tout est résolu à
   l'amorçage via `${OIDC_ISSUER_URL}/.well-known/openid-configuration`.
2. **Claims normalisés.** Les rôles applicatifs sont lus depuis le claim
   `groups` (tableau plat de chaînes). Le chemin est configurable via
   `OIDC_CLAIM_ROLES` pour rester rétro-compatible (`realm_access.roles`).
3. **Aucun nom de fournisseur dans la logique métier.** Les noms
   `keycloak`, `realm` n'apparaissent que dans la
   documentation, les tests et les commentaires de rétro-compatibilité.
4. **Configuration runtime côté frontend.** Lecture exclusive depuis
   `window.__ANNUMICA_CONFIG__` (servi par `public/config.js`).
5. **Validation stricte au boot.** Schéma Zod côté backend ; assertion
   explicite côté frontend. Toute config invalide bloque le démarrage.
6. **Sécurité.** RS256 obligatoire, vérification via JWKS distant (cache
   30 s / TTL 10 min), PKCE S256, *refresh token rotation*, **tokens en
   mémoire seulement** côté SPA.

---

## 2. Flow Authorization Code + PKCE

```
┌──────────┐                ┌──────────────┐                ┌──────────┐
│ Browser  │                │  Frontend    │                │   IdP    │
│ (User)   │                │  React + SPA │                │  (OIDC)  │
└────┬─────┘                └──────┬───────┘                └────┬─────┘
     │ 1. Visit /admin            │                              │
     ├───────────────────────────>│                              │
     │                            │ 2. ProtectedRoute → no token │
     │                            │    Generate code_verifier    │
     │                            │    + code_challenge (S256)   │
     │                            │ 3. Redirect to authorize     │
     │<───────────────────────────┤                              │
     │ 4. /authorize?response_type=code&code_challenge=…&scope=…│
     ├──────────────────────────────────────────────────────────>│
     │                            │                              │
     │ 5. Login screen                                            │
     │<──────────────────────────────────────────────────────────┤
     │ 6. Submit credentials                                      │
     ├──────────────────────────────────────────────────────────>│
     │                            │                              │
     │ 7. Redirect to redirect_uri?code=…&state=…                 │
     │<──────────────────────────────────────────────────────────┤
     │ 8. /?code=…&state=…        │                              │
     ├───────────────────────────>│                              │
     │                            │ 9. POST /token               │
     │                            │    grant=authorization_code  │
     │                            │    code_verifier=…           │
     │                            ├─────────────────────────────>│
     │                            │ 10. { access_token,          │
     │                            │       id_token,              │
     │                            │       refresh_token }        │
     │                            │<─────────────────────────────┤
     │                            │ 11. Store in InMemory store  │
     │                            │     and rewrite history      │
     │                            │     (drop ?code from URL)    │
     │                            │                              │
     │                                                           │
     │            ┌───────────────────────────────┐              │
     │            │  Backend Annumica (Express)   │              │
     │            └──────────────┬────────────────┘              │
     │ 12. fetch /api/categories │                               │
     │     Authorization: Bearer access_token                    │
     ├───────────────────────────>                               │
     │                            │ 13. authMiddleware:          │
     │                            │     verify signature via JWKS│
     │                            │     check iss + aud + RS256  │
     │                            │     extract groups → user    │
     │                            │ 14. requireRoles(...)        │
     │                            │ 15. 200 OK + JSON            │
     │<───────────────────────────                               │
     │                            │                              │
     │            ~~~ Silent renew before access_token expiry ~~~│
     │                            │ POST /token                  │
     │                            │ grant=refresh_token          │
     │                            ├─────────────────────────────>│
     │                            │<─────────────────────────────┤
```

Détails implémentation :

- Étapes 2-3 : [`frontend/src/auth/AuthProvider.tsx`](../frontend/src/auth/AuthProvider.tsx)
  + [`user-manager.ts`](../frontend/src/auth/user-manager.ts).
  PKCE est géré par `oidc-client-ts` (S256 par défaut sur `response_type=code`).
- Étape 11 : `WebStorageStateStore` adossé à `InMemoryWebStorage`. Volatil
  par construction — un hard-reload purge la session côté SPA, ce qui est
  le comportement souhaité pour limiter l'exposition XSS.
- Étapes 13-14 : [`backend/src/auth/middleware.ts`](../backend/src/auth/middleware.ts)
  + [`jwt.verifier.ts`](../backend/src/auth/jwt.verifier.ts) +
  [`rbac.ts`](../backend/src/auth/rbac.ts).
- Renew : `automaticSilentRenew: true` sur le `UserManager`. Si un
  *refresh token* est présent (l'IdP doit l'émettre), le renew passe par
  l'endpoint token ; sinon `oidc-client-ts` retombe sur un iframe SSO.

---

## 3. Variables d'environnement (backend)

Voir [`README.md`](../README.md#variables-denvironnement-backend) pour le
tableau complet. Schéma Zod faisant foi : [`oidc.config.ts`](../backend/src/auth/oidc.config.ts).

## 4. Configuration runtime (frontend)

Schéma faisant foi : [`runtime-config.ts`](../frontend/src/auth/runtime-config.ts)
et [`env.d.ts`](../frontend/src/env.d.ts).

```js
window.__ANNUMICA_CONFIG__ = {
  oidcAuthority:     'https://idp.example.com/realms/annumica',
  oidcClientId:      'annumica-frontend',
  oidcRedirectUri:   'https://app.example.com/',
  oidcPostLogoutUri: 'https://app.example.com/',
  oidcScopes:        'openid profile email groups',
  apiBaseUrl:        '/api',
  claimRoles:        'groups',
};
```

---

## 5. Configuration Keycloak

| Concept Annumica | Keycloak |
|---|---|
| **Issuer** | `${KC_URL}/realms/<realm>` |
| **Discovery** | `${issuer}/.well-known/openid-configuration` |
| **JWKS** | `${issuer}/protocol/openid-connect/certs` |
| **Authorization endpoint** | `${issuer}/protocol/openid-connect/auth` |
| **Token endpoint** | `${issuer}/protocol/openid-connect/token` |
| **Userinfo endpoint** | `${issuer}/protocol/openid-connect/userinfo` |
| **End session endpoint** | `${issuer}/protocol/openid-connect/logout` |
| **Algorithme** | RS256 (default signature algorithm) |
| **Client public (SPA)** | `annumica-frontend`, `publicClient: true`, PKCE S256 forcé via attribute |
| **Client confidentiel (API)** | `annumica-backend`, `secret`, `fullScopeAllowed: true` |
| **Mapper d'audience** | `oidc-audience-mapper` sur `annumica-frontend` → `included.client.audience = annumica-backend`, `access.token.claim = true`. **Obligatoire** — voir la note ci-dessous. |
| **Claim `groups`** | Group Membership Mapper sur le client scope `groups`, `full.path = false`, exposé sur access/ID/userinfo. Le scope doit être ajouté aux *Default client scopes* des DEUX clients — il n'est pas dans les `defaultDefaultClientScopes` du realm. |
| **Service Accounts** | Activé sur `annumica-backend`, avec les rôles clients `realm-management` : `manage-users`, `view-users`, `query-users`, `query-groups`. Requis par l'écran d'administration des utilisateurs — cf. [`docs/USERS.md`](USERS.md). |
| **Groupes** | Top-level groups : `annumica-admin`, `annumica-editor`, `annumica-user`, `annumica-readonly`, `annumica-import-data` |
| **Refresh tokens** | Activés via attribute `use.refresh.tokens: true` |
| **Access token TTL** | `accessTokenLifespan = 300` |
| **SSO idle timeout** | `ssoSessionIdleTimeout = 1800` |
| **Logout `front-channel`** | `frontchannelLogout: true` sur le client |

Le tableau ne contient AUCUNE info dont le code applicatif aurait besoin
— le code ne traverse jamais la deuxième colonne. Il sert uniquement à
l'opérateur qui configure ou audite l'IdP.

> **Les deux oublis qui cassent une configuration faite à la main.**
>
> 1. **Le mapper d'audience.** Annumica identifie ses rôles par des
>    **groupes**, jamais par des rôles clients. Keycloak n'ajoute donc
>    aucune audience automatiquement dans le jeton émis pour
>    `annumica-frontend` : sans ce mapper, `aud` ne contient pas
>    `annumica-backend`, et `jwt.verifier.ts` rejette **tous** les appels
>    API. Symptôme : connexion réussie, puis `401 Invalid token` sur
>    chaque requête.
> 2. **`full.path` à `false`.** À `true`, le claim vaut `/annumica-admin`
>    (slash initial) et ne correspond plus à `ROLES.ADMIN`. Symptôme :
>    connexion réussie, aucun droit, **aucun message d'erreur**.
>
> L'échec silencieux du second cas est la raison pour laquelle ces deux
> lignes sont signalées ici plutôt que laissées au tableau.

> **Note de portabilité.** Le contrat OIDC du code reste générique. Pour
> brancher Annumica sur un autre IdP conformant (Auth0, Azure AD, Zitadel,
> Authelia, …), il faut reproduire chez le fournisseur les mêmes claims
> (`groups` plat, `aud=annumica-backend`, RS256) — cf. §7.2.

---

## 6. Tests de validation post-bascule

À exécuter après chaque bascule de fournisseur (avant remise en service).

> **#1 — Discovery accessible.**
>
> ```bash
> curl -fsSL "${OIDC_ISSUER_URL}/.well-known/openid-configuration" \
>   | jq -e '.issuer == env.OIDC_ISSUER_URL' \
>   && echo OK
> ```
> Attendu : `issuer` strictement égal à `OIDC_ISSUER_URL`. Échec ⇒ corriger
> l'URL ou la conf de l'IdP avant d'aller plus loin.

> **#2 — JWKS lisible.**
>
> ```bash
> JWKS=$(curl -fsSL "${OIDC_ISSUER_URL}/.well-known/openid-configuration" | jq -r .jwks_uri)
> curl -fsSL "$JWKS" | jq -e '.keys | length > 0' && echo OK
> ```

> **#3 — RS256 annoncé.**
>
> ```bash
> curl -fsSL "${OIDC_ISSUER_URL}/.well-known/openid-configuration" \
>   | jq -e '.id_token_signing_alg_values_supported | index("RS256")' \
>   && echo OK
> ```

> **#4 — Backend démarre.**
>
> ```bash
> cd backend && npm run dev
> ```
> Logs attendus : `OIDC discovery starting`, puis `OIDC discovery complete`.
> Si la config est invalide, le process exit non-zéro avec un message Zod
> détaillé.

> **#5 — Login frontend complet.**
>
> Naviguer à http://localhost:3001/, déclencher le redirect, se connecter
> en tant que `admin/admin` (ou équivalent IdP). Attendu : retour sur `/`,
> URL nettoyée du `?code=…`, sidebar visible avec entrée *Catégories*.

> **#6 — JWT contient `groups`.**
>
> Dans la console navigateur :
>
> ```js
> JSON.parse(atob((await window.userManager.getUser()).access_token.split('.')[1]))
> ```
> (ou inspecter le payload via jwt.io). Attendu : claim `groups` non vide,
> contenant au moins l'un des quatre rôles `annumica-*`.

> **#7 — Autorisations respectées (admin).**
>
> Sur le compte `admin`, ouvrir `/admin/categories`. Attendu : page
> rendue. Sur le compte `readonly`, idem : attendu redirect vers `/forbidden`.

> **#8 — Refresh token rotation.**
>
> Attendre 5 min (TTL access token = 300 s). L'app doit continuer à
> fonctionner sans login intermédiaire. Vérifier dans la Network tab du
> navigateur la présence d'une requête `POST /token` avec
> `grant_type=refresh_token` quelques secondes avant l'expiration.

---

## 7. Migration pas à pas

### 7.1 Recréer un realm Keycloak from scratch

Sur une instance KC vierge, l'import du realm est entièrement déclaratif :

```bash
# 1. Login admin master
ADMIN_TOKEN=$(curl -s -X POST \
  ${KC_URL}/realms/master/protocol/openid-connect/token \
  -d 'grant_type=password' -d 'client_id=admin-cli' \
  -d 'username=admin' -d 'password=<MDP>' | jq -r .access_token)

# 2. Importer auth/keycloak/realm-export.json
curl -X POST ${KC_URL}/admin/realms \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data @auth/keycloak/realm-export.json

# 3. Redémarrer le backend pour vider son cache token
```

Le realm-export contient déjà Service Accounts, mappers role/audience,
Full Scope Allowed et les 4 groupes `annumica-*` (cf.
[`auth/keycloak/README.md`](../auth/keycloak/README.md)).

### 7.2 Vers un IdP externe (Auth0, Azure AD, Zitadel, …)

Pré-requis sur l'IdP cible :

- Application OIDC créée, deux clients : `annumica-backend` (confidential)
  et `annumica-frontend` (public PKCE S256).
- URL de redirection enregistrée : `https://<frontend>/`.
- Cinq groupes (ou *roles* selon la terminologie de l'IdP) :
  `annumica-admin`, `annumica-editor`, `annumica-user`, `annumica-readonly`,
  `annumica-import-data`. Ce dernier ouvre l'assistant d'import CSV / Excel
  (voir [IMPORT.md](./IMPORT.md)) ; il est volontairement séparé de
  `annumica-editor` parce qu'un import écrit des milliers de lignes d'un coup.
- Mapping pour qu'ils apparaissent dans un claim plat
  (`groups` par défaut, sinon configurer `OIDC_CLAIM_ROLES`).
- RS256 dans `id_token_signing_alg_values_supported`.
- Claim `aud` contenant `annumica-backend` dans les tokens d'accès.

Bascule :

```bash
docker compose down                                    # tous profils
cp ../deploy/env.external.example .env                 # éditer
cp ../deploy/config.external.js ../frontend/public/config.js   # éditer
docker compose up                                      # sans --profile
```

Aucun rebuild d'image n'est requis. `frontend/public/config.js` est servi
statiquement et l'image backend lit `OIDC_ISSUER_URL` au boot.

Vérifications à enchaîner : §6 #1 → §6 #8.

---

## 8. Diagnostic en cas d'échec

| Symptôme | Cause probable | Investigation |
|---|---|---|
| Backend exit avec `Invalid OIDC configuration:` | Variable manquante / URL invalide | Lire le message Zod, corriger `.env` |
| Backend log `OIDC issuer … did not advertise a jwks_uri` | Discovery cassée côté IdP | Test #1 du §6 |
| Frontend console `Annumica runtime configuration error: …` | `public/config.js` manquant ou clé manquante | Vérifier la balise `<script>` dans `index.html`, le contenu du fichier |
| 401 sur toutes les requêtes API authentifiées | Audience incorrecte, ou token signé par un issuer différent | Décoder le token (test #6), comparer `iss` et `aud` |
| 403 systématique | Le compte n'a aucun des quatre groupes Annumica | Vérifier les groupes côté IdP |
| Refresh ne s'exécute pas | L'IdP n'émet pas de `refresh_token` (scope manquant) | Ajouter `offline_access` à `oidcScopes` dans `config.js` |
| Redirect en boucle entre app et IdP | `redirect_uri` non enregistré côté IdP | Comparer caractère par caractère avec ce que l'IdP a en base |

---

## 9. Références internes

- Backend : [`backend/src/auth/`](../backend/src/auth/)
- Frontend : [`frontend/src/auth/`](../frontend/src/auth/)
- Configurations IdP : [`auth/`](../auth/)
- Templates de déploiement : [`deploy/`](../deploy/)
- Tests Vitest : [`backend/src/auth/__tests__/`](../backend/src/auth/__tests__/)
- Tests e2e Playwright : [`tests/e2e/`](../tests/e2e/)
