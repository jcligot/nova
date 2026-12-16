# Keycloak — configuration Annumica

Ce dossier versionne le **realm Keycloak** consommé par Annumica. Le fichier
[realm-export.json](realm-export.json) est la **seule source de vérité** côté
IdP : aucune modification ne doit être faite directement dans la console
d'administration Keycloak sans être répercutée ici.

> **Import auto-suffisant.** À partir d'une instance KC vierge, un simple
> *Create realm → Resource file* recrée TOUT (realm, scopes, clients, mappers,
> rôles de service-account, utilisateurs dev). Aucune intervention manuelle
> n'est requise après import.

---

## 1. Ce que contient le realm

### 1.1 Paramètres généraux

| Champ | Valeur |
|---|---|
| Nom du realm | `annumica` |
| Algorithme de signature | RS256 |
| `accessTokenLifespan` | 300 s |
| `ssoSessionIdleTimeout` | 1800 s |
| Inscription publique | désactivée |
| Login par e-mail | autorisé |

### 1.2 Groupes RBAC

`annumica-admin`, `annumica-editor`, `annumica-user`, `annumica-readonly`.

Ces noms doivent être **strictement identiques** aux constantes
[`ROLES.*`](../../shared/src/types/users.ts) : ce sont les valeurs littérales
émises dans le claim `groups`.

### 1.3 Client scopes

| Scope | Type | Mappers fournis |
|---|---|---|
| `groups` | Default | Group Membership (`full.path=false`, claim `groups`) |
| `profile` | Default | username, full name, family name, given name |
| `email` | Default | email, email_verified |

### 1.4 Clients OAuth2

| `clientId` | Type | Particularités |
|---|---|---|
| `annumica-frontend` | Public, PKCE S256 forcé | Mapper Audience qui ajoute `annumica-backend` dans le claim `aud` du token d'accès |
| `annumica-backend` | Confidentiel, Service accounts ON | `fullScopeAllowed: true` + mappers realm-roles/client-roles/audience-resolve ; service account avec rôles `realm-management.{manage-users, view-users, query-users, query-groups, view-realm}` pour piloter l'Admin API depuis l'app |
| `annumica-integration` | Confidentiel, Service accounts ON | Client **machine-to-machine** dédié à l'Admin API Keycloak, indépendant de l'application. Mêmes rôles `realm-management` que ci-dessus. **Ni mapper d'audience, ni scope `groups`** : il ne parle pas à l'API Annumica. Secret : `annumica-integration-dev-secret` — à roter hors développement. |

### 1.5 Utilisateurs de développement

`admin/admin`, `editor/editor`, `user/user`, `readonly/readonly`. À
**supprimer** ou à mots de passe rotés avant tout déploiement non local.

Deux users techniques sont aussi présents, `service-account-annumica-backend`
et `service-account-annumica-integration` — les utilisateurs internes liés aux
clients du même nom, qui portent les permissions d'appel à l'Admin API.

> **Ils sont invisibles dans la section *Users* de la console.** Keycloak
> exclut les comptes de service de la recherche utilisateurs : ni
> `search=service-account`, ni le nom complet ne renvoient quoi que ce soit
> (vérifié sur KC 23.0.7 et 25.0). Seul un `GET /users?username=…&exact=true`
> les retourne.
>
> Chemin réel dans l'UI : **Clients → `<le client>` → onglet *Service accounts
> roles***. L'onglet n'apparaît que si Service Accounts est activé, et c'est
> là que se vérifient les rôles `realm-management`. Un lien y mène à la fiche
> de l'utilisateur technique.

---

## 2. Import dans une instance Keycloak

### 2.1 Via Docker Compose (profil `keycloak`)

```bash
docker compose --profile keycloak up
```

Le service `keycloak` monte ce fichier en `/opt/keycloak/data/import/realm-export.json`
et démarre avec `start-dev --import-realm`. À la première exécution, le realm
est créé ; aux suivantes, l'import est ignoré tant que le realm existe.

### 2.2 Via l'UI (instance KC existante)

1. Console d'admin → menu déroulant des realms → *Create realm*.
2. *Resource file* → sélectionner `realm-export.json`.
3. *Create*.

Tu te retrouves dans le realm `annumica`. Vérifie en passant :

- `Client scopes` → 3 lignes : `groups`, `profile`, `email` (+ les standards auto-créés).
- `Clients` → `annumica-frontend` et `annumica-backend`.
- `Clients → annumica-backend → onglet "Service accounts roles"` → 4 rôles
  `realm-management.{manage-users, view-users, query-users, query-groups}` +
  `view-realm`.
- `Groups` → 4 entrées `annumica-*`.
- `Users` → 4 utilisateurs dev + service account.

### 2.3 Via la REST Admin API

```bash
# 1. Token admin du realm master
ADMIN_TOKEN=$(curl -s -X POST \
  http://192.168.1.176:9080/realms/master/protocol/openid-connect/token \
  -d 'grant_type=password' \
  -d 'client_id=admin-cli' \
  -d 'username=admin' \
  -d 'password=<TON_MDP_ADMIN>' | jq -r .access_token)

# 2. Création du realm depuis le JSON
curl -X POST http://192.168.1.176:9080/admin/realms \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data @realm-export.json
```

---

### 2.4 Déploiement sous un sous-chemin (`/vauban`, `/annumica`, …)

Le realm versionné ne déclare que des URI `localhost` — il vise le poste de
développement. Une instance servie sous `https://serveur/vauban/` a besoin
d'URI différentes, sinon Keycloak refuse le retour de connexion avec
**« Invalid parameter: redirect_uri »**.

[`render-realm.py`](render-realm.py) rend l'export de référence pour un hôte
et un sous-chemin donnés :

```bash
python3 auth/keycloak/render-realm.py     --host https://serveur --base-path /vauban     -o /tmp/realm-vauban.json
```

Cinq valeurs changent, toutes sur le client `annumica-frontend` :

| Champ | Valeur rendue |
|---|---|
| `redirectUris` | `https://serveur/vauban/*` |
| `webOrigins` | `https://serveur` — une origine, **sans** le sous-chemin : CORS raisonne en origines, pas en chemins |
| `rootUrl` | `https://serveur/vauban` |
| `baseUrl` | `/` |
| `post.logout.redirect.uris` | `https://serveur/vauban/*` |

Mappers, groupes et client scopes sont laissés **strictement intacts** : ce
sont eux le contrat avec le code applicatif, ils ne dépendent pas de l'URL.

Le sous-chemin est normalisé — `vauban`, `/vauban`, `/vauban/` et `//vauban//`
produisent tous `https://serveur/vauban/*`. `--base-path /` rend un realm à la
racine. Un `--host` contenant un chemin est refusé plutôt que concaténé
silencieusement.

Ces URI doivent correspondre à ce que construit `config.js` :
`window.location.origin + <base href>`, où le `<base href>` vient du préfixe
d'exposition. Une entrée `https://serveur/*` sans le sous-chemin fonctionne
aussi, mais élargit la surface autorisée à tout le domaine.

Le script ne pousse rien : il écrit un JSON, à importer par l'un des trois
moyens ci-dessus.

---

## 3. Vérifier la configuration après import

```bash
# A. Discovery
curl -s http://192.168.1.176:9080/realms/annumica/.well-known/openid-configuration \
  | jq '{issuer, scopes_supported, id_token_signing_alg_values_supported}'
```

Attendu : `scopes_supported` contient `openid`, `profile`, `email`, `groups`,
`offline_access` ; signature inclut `RS256`.

```bash
# B. Le service account a-t-il bien les bons rôles ?
TOKEN=$(curl -s -X POST \
  http://192.168.1.176:9080/realms/annumica/protocol/openid-connect/token \
  -d 'grant_type=client_credentials' \
  -d 'client_id=annumica-backend' \
  -d 'client_secret=annumica-dev-secret' \
  | jq -r .access_token)

echo "$TOKEN" | cut -d. -f2 | base64 -d 2>/dev/null \
  | jq '.resource_access["realm-management"].roles'

# Attendu : tableau contenant view-realm, manage-users, view-users, query-users, query-groups
```

```bash
# C. L'Admin API répond ?
curl -s -w "\nHTTP %{http_code}\n" \
  -H "Authorization: Bearer $TOKEN" \
  http://192.168.1.176:9080/admin/realms/annumica/groups | jq '.[].name'

# Attendu : 200 + ["annumica-admin", "annumica-editor", "annumica-readonly", "annumica-user"]
```

```bash
# D. Le login SPA produit un token avec aud=annumica-backend ?
SPA_TOKEN=$(curl -s -X POST \
  http://192.168.1.176:9080/realms/annumica/protocol/openid-connect/token \
  -d 'grant_type=password' \
  -d 'client_id=annumica-frontend' \
  -d 'username=admin' -d 'password=admin' \
  -d 'scope=openid profile email groups' \
  | jq -r .access_token)

echo "$SPA_TOKEN" | cut -d. -f2 | base64 -d 2>/dev/null \
  | jq '{iss, aud, preferred_username, name, email, groups}'

# Attendu : aud="annumica-backend", groups=["annumica-admin"], name="Admin Annumica"
# Note : ce test n'est possible que si Direct Access Grants est temporairement
#        activé sur annumica-frontend (désactivé par défaut pour la sécu).
```

---

## 4. Export après modification

Si tu modifies le realm via l'UI (par ex. pour ajouter un mapper), exporte
puis re-versionne :

```bash
docker exec keycloak \
  /opt/keycloak/bin/kc.sh export \
  --dir /tmp/export --realm annumica \
  --users realm_file
docker cp keycloak:/tmp/export/annumica-realm.json auth/keycloak/realm-export.json
```

> **Important.** Après ré-export, vérifie surtout :
> - `clients[annumica-backend].fullScopeAllowed = true`
> - `clients[annumica-backend].protocolMappers` contient `realm roles`, `client roles`, `audience resolve`
> - L'utilisateur `service-account-annumica-backend` a bien `clientRoles["realm-management"]`
> - Le mapper `groups-mapper` du scope `groups` a `full.path = false`

Sans cela, Annumica perdra soit ses claims, soit les permissions d'Admin API.

---

## 5. Recréer le realm from scratch

Sur une nouvelle instance KC (ou en cas de bug du realm courant) :

```bash
# 1. Supprimer l'ancien realm si présent
ADMIN_TOKEN=$(curl -s -X POST \
  http://192.168.1.176:9080/realms/master/protocol/openid-connect/token \
  -d 'grant_type=password' -d 'client_id=admin-cli' \
  -d 'username=admin' -d 'password=<MDP>' | jq -r .access_token)

curl -X DELETE \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  http://192.168.1.176:9080/admin/realms/annumica

# 2. Réimporter depuis le JSON (cf. §2.3)
curl -X POST http://192.168.1.176:9080/admin/realms \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data @realm-export.json

# 3. Redémarrer Annumica (vider le cache token côté backend)
cd backend && npm run dev   # Ctrl+C avant si déjà lancé
```

Tu retrouves un realm prêt à l'emploi, login `admin/admin`, page Utilisateurs
fonctionnelle.

---

## 6. Pièges connus

| Symptôme | Cause | Remède |
|---|---|---|
| Backend log `missing required "aud" claim` | Mapper Audience absent côté `annumica-frontend` | Re-vérifier la section `protocolMappers` du client `annumica-frontend` dans le JSON |
| App reçoit `403 unknown_error` sur `/admin/users` | Service account sans les rôles `realm-management` | Vérifier l'utilisateur `service-account-annumica-backend` (existe ? clientRoles ?) |
| Token sans `realm_access` ni `resource_access` | Mappers `realm roles` / `client roles` absents du client `annumica-backend` | Vérifier la section `protocolMappers` du client |
| Sidebar affiche le `sub` UUID au lieu du nom | Scope `profile` ne contient pas les bons mappers, ou non attaché au client frontend | Vérifier scope `profile` et son attachement |
| Login SPA `Invalid scopes: openid profile email groups` | Scopes `profile`/`email` non créés | Réimporter le JSON (ils sont déclarés dans `clientScopes`) |
| Keycloak affiche `Invalid parameter: redirect_uri` avant tout retour dans l'app | Instance servie sous un sous-chemin, mais `redirectUris` déclarés à la racine | Rendre le realm avec [`render-realm.py`](render-realm.py) — cf. §2.4 |
