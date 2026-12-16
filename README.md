# Annumica

Annumica est un applicatif **d'annuaire configurable** : un opérateur définit
des catégories et des champs typés, et les utilisateurs renseignent des
entrées qui suivent ce schéma. La stack repose sur Node.js + Express +
Drizzle ORM côté backend, React 19 + Vite côté frontend, et PostgreSQL
en stockage. L'authentification est déléguée à **Keycloak** — le contrat
OIDC reste générique et fonctionne avec tout IdP conformant
(Auth0, Azure AD, Zitadel, …) sans modification de code.

```
annumica/
├── backend/                 Node.js + Express + Drizzle (TypeScript strict)
├── frontend/                React 19 + Vite + Tailwind (TypeScript strict)
├── shared/                  Types partagés (DTOs, ROLES.*)
├── docker/                  docker-compose.yml (profil keycloak)
├── auth/                    Configuration IdP versionnée (realm Keycloak)
├── deploy/                  Templates .env + config.js
├── tests/e2e/               Playwright (validation OIDC Keycloak)
└── docs/                    Documentation (AUTH.md, USERS.md, IMPORT.md, …)
```

---

## Démarrage rapide

### Avec Docker Compose et Keycloak local

```bash
# 1. Choisir le fournisseur d'identité
cp deploy/env.keycloak.example  docker/.env
cp deploy/config.keycloak.js    frontend/public/config.js

# 2. Démarrer la stack
cd docker
docker compose --profile keycloak up
```

L'application est accessible sur **http://localhost:3001/**. Comptes de
développement (mot de passe = identifiant) : `admin`, `editor`, `user`,
`readonly`.

### Avec un IdP externe

```bash
cp deploy/env.external.example  docker/.env
cp deploy/config.external.js    frontend/public/config.js
# éditer les deux fichiers pour pointer sur votre IdP
cd docker
docker compose up        # SANS --profile
```

### Hors Docker (dev sur le poste)

```bash
npm install
npm run dev:backend     # backend sur :4001
npm run dev:frontend    # frontend sur :3001 (Vite)
```

---

## Authentification

Annumica respecte un **contrat OIDC normalisé** qui le rend portable entre
fournisseurs sans recompilation. Le détail complet est dans
[`docs/AUTH.md`](docs/AUTH.md). Résumé en 5 points :

1. **Discovery dynamique uniquement.** Le code applicatif n'a aucune URL
   d'endpoint codée en dur. Tout est résolu à l'amorçage via
   `${OIDC_ISSUER_URL}/.well-known/openid-configuration`.
2. **Algorithme.** RS256 imposé. Vérification via le JWKS distant publié
   par l'issuer (cooldown 30 s, TTL 10 min).
3. **PKCE S256** obligatoire côté SPA, *refresh token rotation* activée.
4. **Claim de rôles.** Tableau plat `groups` par défaut. Configurable via
   `OIDC_CLAIM_ROLES` (chemins pointés acceptés pour rétro-compatibilité).
5. **Stockage des tokens en mémoire** côté frontend (pas de localStorage),
   pour limiter l'impact d'un XSS.

### Variables d'environnement (backend)

| Variable | Obligatoire | Défaut | Description |
|---|---|---|---|
| `OIDC_ISSUER_URL` | ✅ | — | URL de l'issuer OIDC (sans suffixe `.well-known/`) |
| `OIDC_CLIENT_ID` | ✅ | — | Identifiant du client confidentiel backend |
| `OIDC_CLIENT_SECRET` | ✅ | — | Secret associé |
| `OIDC_AUDIENCE` | non | = `OIDC_CLIENT_ID` | Audience attendue dans le JWT |
| `OIDC_CLAIM_ROLES` | non | `groups` | Chemin vers le tableau de rôles |
| `OIDC_CLAIM_USERNAME` | non | `preferred_username` | Chemin vers le username |
| `OIDC_CLAIM_EMAIL` | non | `email` | Chemin vers l'email |
| `OIDC_CLAIM_NAME` | non | `name` | Chemin vers le display name |
| `OIDC_PROVIDER` | non | — | Étiquette libre, logs uniquement |

Validation Zod au démarrage : si une variable obligatoire manque, le serveur
**refuse de démarrer** avec un message explicite.

### Configuration runtime (frontend)

Le frontend ne lit **jamais** la configuration OIDC depuis `import.meta.env`.
Elle est servie statiquement via [`frontend/public/config.js`](frontend/public/config.js)
et chargée avant le bundle React. Editer ce fichier ne demande aucun rebuild.

### Procédure de bascule

Pour passer d'un fournisseur à l'autre, **3 fichiers à toucher**, aucun
code à recompiler :

1. `docker/.env` ← `deploy/env.<provider>.example`
2. `frontend/public/config.js` ← `deploy/config.<provider>.js`
3. La stack docker (profil correspondant) ou l'IdP externe

Détail pas-à-pas : [`docs/AUTH.md` § Migration](docs/AUTH.md#migration-pas-à-pas).

---

## Recherche

La recherche de l'annuaire (`GET /api/entries?search=`, l'autocomplétion et
le tableau) est **floue** : elle tolère les fautes de frappe et les accents
manquants, classe par pertinence, et restreint le résultat à chaque mot
ajouté.

| Saisie | Résultat |
|---|---|
| `dupont` | `Marie Dupont` avant `Jean Dupond` |
| `marsielle` | trouve `Marseille` |
| `peron` | trouve `Péron` |
| `capitaine marseille` | seulement les entrées qui matchent **les deux** mots |

Six variables optionnelles pilotent le moteur ; les valeurs par défaut
conviennent à un déploiement standard :

| Variable | Défaut | Rôle |
|---|---|---|
| `SEARCH_FUZZY_ENABLED` | `true` | `false` restaure le `ILIKE` d'origine |
| `SEARCH_FUZZY_THRESHOLD` | `0.3` | Tolérance (`0` = exact, `1` = tout) |
| `SEARCH_FUZZY_MIN_QUERY_LENGTH` | `2` | En dessous, repli sur `ILIKE` |
| `SEARCH_INDEX_MAX_ENTRIES` | `50000` | Au-delà, l'index n'est pas construit |
| `SEARCH_INDEX_TTL_MS` | `60000` | Latence de propagation entre réplicas |
| `SEARCH_MAX_RESULTS` | `2000` | Plafond de résultats classés |

Détail du fonctionnement, du modèle de cohérence multi-réplicas et des cas de
repli sur SQL : [`docs/SEARCH.md`](docs/SEARCH.md).

---

## Doublons

Écran **Doublons** (`annumica-admin` ou `annumica-editor`) : un rapport d'audit
qui rapproche les entrées **d'une même catégorie** se ressemblant — faute de
frappe, abréviation, mots intervertis, accent oublié, coordonnée commune. Il ne
fusionne rien et ne bloque aucune saisie : il propose des rapprochements,
l'opérateur tranche.

Le score d'une paire est la moyenne pondérée des similarités champ par champ.
Un champ marqué `unique` pèse trois fois un champ ordinaire, et seuls les
champs renseignés **des deux côtés** comptent : une fiche moins complète que sa
jumelle n'est pas pénalisée. Trois niveaux de sévérité sont proposés à l'écran
(`Strict`, `Équilibré`, `Large`).

| Variable | Défaut | Rôle |
|---|---|---|
| `DUPLICATES_THRESHOLD` | `0.8` | Seuil par défaut du rapport |
| `DUPLICATES_MAX_ENTRIES` | `20000` | Au-delà, la catégorie n'est pas analysée |
| `DUPLICATES_MAX_PAIRS` | `400000` | Plafond de paires notées |
| `DUPLICATES_MAX_GROUPS` | `200` | Groupes affichés, les mieux notés d'abord |

Algorithme (normalisation par type, Dice + Levenshtein, blocking) et contrat
d'API : [`docs/DUPLICATES.md`](docs/DUPLICATES.md).

---

## Export d'une catégorie

Depuis l'annuaire, une fois une catégorie sélectionnée, deux boutons
**Exporter en CSV** et **Exporter en PDF**. Réservés à `annumica-admin` et
`annumica-editor` — les autres rôles ne voient pas les boutons **et** se font
refuser par l'API.

| Format | Usage | Contenu |
|---|---|---|
| CSV | Données | Complet, jamais tronqué. BOM UTF-8 + séparateur `;` (Excel FR), injection de formules neutralisée. |
| PDF | Présentation | Tableau paysage imprimable, plafonné à 2 000 lignes avec mention explicite en tête si tronqué. |

### Sécurisation côté serveur

Le masquage des boutons dans le SPA est une commodité d'affichage, **jamais**
une protection : un `curl` avec un jeton valide contournerait n'importe quel
test côté navigateur. La barrière est la chaîne de middlewares appliquée avant
que le handler ne touche la base, dans
[`backend/src/routes/categories.ts`](backend/src/routes/categories.ts) :

```ts
const canExport = [authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR)] as const;

router.get('/:id/export.csv', ...canExport, handler);
router.get('/:id/export.pdf', ...canExport, handler);
```

- `authMiddleware` → **401** si le jeton est absent, expiré ou mal signé
  (RS256 vérifié contre le JWKS distant, `iss` et `aud` contrôlés).
- `requireRoles(...)` → **403** si le claim `groups` ne contient aucun des
  rôles attendus.

Le point décisif : les rôles sont lus **dans le jeton signé par l'IdP**, jamais
dans le corps, l'URL ou un en-tête fourni par le client. Un appelant ne peut
donc pas se déclarer `editor`. Le périmètre par catégorie s'applique ensuite,
et renvoie **404** plutôt que 403 pour ne pas confirmer l'existence de ce qu'il
masque.

---

## Rôles applicatifs

Les rôles sont les noms littéraux des groupes IdP — il n'y a **aucune
table de correspondance** dans le code :

| Constante (`shared/src/types/users.ts`) | Valeur littérale | Rôle métier |
|---|---|---|
| `ROLES.ADMIN` | `annumica-admin` | Configuration des catégories, des champs, suppression d'entrées |
| `ROLES.EDITOR` | `annumica-editor` | Création et édition d'entrées |
| `ROLES.USER` | `annumica-user` | Utilisateur authentifié standard |
| `ROLES.READONLY` | `annumica-readonly` | Lecture seule explicite |

`ROLES.USER` est en outre **restreint par catégorie** : un compte porteur
d'`annumica-user` ne voit que les catégories qui lui ont été accordées dans le
dialogue d'administration des utilisateurs (bloc « Catégories accessibles »,
visible uniquement quand ce groupe est coché). Un compte sans périmètre défini
ne voit rien — voir [`docs/USERS.md`](docs/USERS.md) section 5.

Ces quatre noms doivent exister sur l'IdP cible. Pour Keycloak ils sont
déjà provisionnés par [`auth/keycloak/realm-export.json`](auth/keycloak/realm-export.json).

---

## Scripts

| Commande | Effet |
|---|---|
| `npm run dev` | Démarre backend + frontend en parallèle (host) |
| `npm run dev:backend` | Backend seul (`tsx watch`) |
| `npm run dev:frontend` | Frontend seul (`vite`) |
| `npm test --workspace=@annumica/backend` | Tests Vitest (auth, imports, recherche) |
| `npm run db:generate` | Drizzle — génère les migrations |
| `npm run db:migrate` | Drizzle — applique les migrations |
| `npm run db:push` | Drizzle — synchronisation directe (dev) |
| `npm run db:studio` | Drizzle Studio |

---

## Tests

- **Vitest** côté backend : `cd backend && npm test`
  - Couvre `oidc.config`, `claims.extractor`, `rbac` (27 tests).
  - Couvre `search/fuzzy` et `search/config` (28 tests).
  - Couvre `permissions/category-scope` (11 tests).
  - Couvre `exports/category-export` (12 tests).
  - Couvre `duplicates/similarity`, `duplicates/detector` et
    `duplicates/config` (42 tests).
- **Playwright** end-to-end : `cd tests/e2e && npm test`
  - Lance la stack Keycloak Compose et vérifie le login + les
    autorisations RBAC (admin / readonly).

---

## Documentation complémentaire

- [`docs/AUTH.md`](docs/AUTH.md) — contrat OIDC, flow Authorization Code + PKCE,
  configuration Keycloak, 8 tests de validation post-bascule, procédure
  de migration vers un IdP externe.
- [`docs/SEARCH.md`](docs/SEARCH.md) — recherche floue Fuse.js : options retenues,
  modèle de cohérence de l'index en mémoire, repli sur SQL, variables
  `SEARCH_*`, impact sur le contrat de `GET /api/entries`.
- [`docs/DUPLICATES.md`](docs/DUPLICATES.md) — vérification de doublons par
  catégorie : normalisation par type de champ, calcul du score, blocking,
  variables `DUPLICATES_*`, contrat de `GET /api/duplicates`.
- [`docs/USERS.md`](docs/USERS.md) — gestion des utilisateurs : proxy direct vers
  l'Admin API Keycloak (aucune synchronisation), rôles/groupes, droits
  `realm-management` requis, traduction des erreurs.
- [`auth/README.md`](auth/README.md) — vue d'ensemble de la configuration IdP versionnée.
- [`auth/keycloak/README.md`](auth/keycloak/README.md) — import/export realm Keycloak.
- [`deploy/k3s/README.md`](deploy/k3s/README.md) — déploiement sur cluster k3s (manifestes bruts / Kustomize).
- [`deploy/k3s/helm/README.md`](deploy/k3s/helm/README.md) — déploiement k3s via **Helm** (chart paramétrable).
- [`deploy/k3s/argocd/README.md`](deploy/k3s/argocd/README.md) — GitOps avec ArgoCD + Image Updater (Zot).
- [`deploy/k3s/airgap/README.md`](deploy/k3s/airgap/README.md) — déploiement air-gap (USB → Zot).
- [`MIGRATION_PLAN.md`](MIGRATION_PLAN.md) — historique du refactoring v2.

---

## Licence

Privé — tout droit réservé. Voir l'organisation propriétaire.
