# Gestion des utilisateurs — proxy vers l'Admin API Keycloak

Ce document décrit d'où viennent les utilisateurs affichés dans
`Administration → Utilisateurs`, comment les écritures sont propagées et ce
que l'exploitant doit configurer côté IdP pour que l'écran fonctionne.

**Le point à retenir : il n'y a aucune synchronisation.** Aucun job, aucun
webhook, aucune table miroir. Chaque affichage interroge Keycloak en direct.

---

## 1. Principes

1. **Keycloak est la seule source de vérité.** Annumica ne conserve aucune
   copie des comptes. Un utilisateur créé directement dans la console
   Keycloak apparaît au rafraîchissement suivant ; un compte supprimé
   disparaît. Rien à importer, rien à réconcilier.
2. **Fonctionnalité volontairement couplée au fournisseur.** L'Admin API
   n'a pas d'équivalent normalisé OIDC — chaque IdP expose sa propre
   surface. Tout ce qui parle à Keycloak est donc concentré dans
   `backend/src/services/keycloak-admin.ts` : un futur adaptateur (Auth0,
   Azure AD, Zitadel, …) n'a que ces fonctions à réimplémenter.
3. **`GET /api/users/me` reste portable.** Cette route dérive sa réponse du
   seul JWT et ne touche jamais l'Admin API. C'est la seule route
   utilisateurs sur laquelle la SPA peut compter quel que soit l'IdP.
4. **Les rôles ne sont jamais stockés.** Ils sont relus dans le claim
   `groups` du jeton à *chaque* requête (`auth/claims.extractor.ts`).
   Changer un groupe dans Keycloak ne prend effet qu'au renouvellement du
   jeton de l'utilisateur concerné.
5. **Le backend s'authentifie en tant que lui-même.** Aucun jeton
   d'administrateur humain n'est manipulé : le service utilise le
   `client_credentials` du client `annumica-backend`.

---

## 2. Chemin d'une lecture

```
SPA — pages/admin-users.tsx (useState/useEffect, pas de cache react-query)
  │
  └─ GET /api/users?search=&first=0&max=20
       │
       └─ backend — routes/users.ts        [authMiddleware + requireRoles(ADMIN)]
            │
            └─ services/keycloak-admin.ts — listUsers()
                 ├─ GET {admin}/users?search&first&max&briefRepresentation=false
                 ├─ GET {admin}/users/count?search
                 └─ GET {admin}/users/{id}/groups        ← une fois PAR utilisateur
```

L'URL `{admin}` n'est pas configurée : elle est **dérivée de
`OIDC_ISSUER_URL`**. L'issuer doit avoir la forme `/realms/<realm>`, sinon
le backend échoue avec un message explicite.

```
OIDC_ISSUER_URL = http://kc:8080/realms/annumica
        ↓
{admin}         = http://kc:8080/admin/realms/annumica
```

L'appartenance aux groupes n'étant pas renvoyée en ligne par l'Admin API,
afficher une page de 20 utilisateurs coûte **22 appels** à Keycloak. La
recherche et la pagination sont déléguées à l'IdP (`search`, `first`,
`max`), jamais faites en mémoire.

---

## 3. Écritures

Elles partent directement dans Keycloak, sans état intermédiaire.

| Route | Effet côté Keycloak |
|---|---|
| `POST /api/users` | `POST /users`, id relu dans l'en-tête `Location`, puis `PUT /users/{id}/groups/{gid}` par groupe |
| `PUT /api/users/:id` | `PUT /users/{id}` (champs fournis uniquement) puis réconciliation des groupes |
| `DELETE /api/users/:id` | `DELETE /users/{id}` |
| `POST /api/users/:id/password` | `PUT /users/{id}/reset-password` |

`syncUserGroups()` est la seule fonction du dépôt qui porte le mot « sync »,
et **ce n'est pas une synchronisation de liste** : c'est une réconciliation
d'appartenances pour *un* utilisateur, au moment où on l'édite. Elle compare
les groupes actuels à ceux demandés, retire l'excédent, ajoute le manquant.
Un groupe demandé mais inexistant dans le realm est ignoré avec un `warn`,
sans faire échouer la requête.

À la création, `emailVerified` est forcé à `true` : le compte est créé par un
administrateur, pas par auto-inscription. Si un mot de passe est fourni, il
est passé dans `credentials[]` avec le drapeau `temporary` demandé.

---

## 4. Rôles et groupes

Les rôles applicatifs **sont** des noms de groupes Keycloak, sans aliasing —
la valeur brute du jeton est comparée telle quelle (`shared/src/types/users.ts`).

| Constante `ROLES.*` | Groupe Keycloak |
|---|---|
| `ADMIN` | `annumica-admin` |
| `EDITOR` | `annumica-editor` |
| `USER` | `annumica-user` |
| `READONLY` | `annumica-readonly` |
| `IMPORT_DATA` | `annumica-import-data` |

`GET /api/users/groups` ne renvoie que les groupes de premier niveau dont le
nom commence par `annumica-`. Un groupe hors de cette convention est
invisible depuis l'écran d'administration — c'est le filtre qui évite de
proposer les groupes métier d'un realm partagé.

**Toutes** les routes d'administration exigent `ROLES.ADMIN`. Seule
`GET /api/users/me` se contente d'un jeton valide.

---

## 5. Périmètre de catégories (`annumica-user`)

Un compte porteur d'`annumica-user` ne voit que les catégories qui lui ont été
explicitement accordées. La sélection se fait dans le dialogue de création /
modification d'un utilisateur : le bloc **Catégories accessibles** n'apparaît
que lorsque le groupe `annumica-user` est coché.

### Règle d'application

Elle est définie une seule fois, dans
[`shared/src/types/permissions.ts`](../shared/src/types/permissions.ts)
(`isCategoryScoped`), et consommée par l'API comme par le SPA — les deux ne
peuvent donc pas diverger :

| Rôles du compte | Restreint ? |
|---|---|
| `annumica-user` | **oui** |
| `annumica-user` + `annumica-editor` | **oui** — la restriction porte sur ce qui est *visible* |
| `annumica-user` + `annumica-admin` | non |
| `annumica-admin` seul | non |
| `annumica-editor` / `annumica-readonly` / `annumica-import-data` seuls | non |

Les administrateurs sont exclus par construction : un admin qui ne verrait pas
une catégorie ne pourrait pas l'accorder.

### Stockage

Table `user_category_permissions (user_id, category_id)`, clé primaire
composite. `user_id` est le `sub` OIDC ; **aucune clé étrangère** ne le porte,
les comptes vivant dans l'IdP et non dans Postgres. `category_id` cascade en
revanche : supprimer une catégorie retire les droits qui la visent, faute de
quoi un identifiant réattribué par la séquence `serial` ressusciterait un
droit sur une autre catégorie. La suppression d'un compte purge ses lignes
explicitement (`DELETE /api/users/:id`).

DDL : [`deploy/sql/2026-09-08-user-category-permissions.sql`](../deploy/sql/2026-09-08-user-category-permissions.sql),
idempotent, ou `drizzle-kit push` comme pour le reste du schéma.

### API

| Route | Rôle | Effet |
|---|---|---|
| `GET /api/users/:id/categories` | `annumica-admin` | `{ userId, categoryIds }` |
| `PUT /api/users/:id/categories` | `annumica-admin` | Remplace le périmètre. **Au moins un identifiant**, sinon 400. |

Remplacement et non fusion : le formulaire envoie la sélection complète, une
fusion rendrait tout retrait impossible. L'écriture est transactionnelle, pour
qu'un échec en cours de route ne laisse pas un périmètre tronqué — c'est-à-dire
un accès silencieusement réduit. Les identifiants de catégories disparues entre
l'affichage du formulaire et sa validation sont ignorés ; si elles ont *toutes*
disparu, la requête est refusée plutôt que d'enregistrer un périmètre vide.

### Fail-closed

Un compte porteur d'`annumica-user` **sans aucune ligne** de permission ne voit
**rien**. C'est délibéré : ouvrir l'accès dans ce cas serait plus confortable à
la migration, mais un oubli de configuration se traduirait alors par un accès
total sans que rien ne le signale — exactement l'inverse de ce que la
fonctionnalité promet.

> **Conséquence au déploiement** : les comptes `annumica-user` créés *avant*
> cette table perdent l'accès tant qu'un administrateur ne leur a pas défini de
> périmètre. La reprise en masse est décrite en commentaire à la fin du script
> SQL ci-dessus.

### Application côté API

Le filtrage vit dans [`backend/src/permissions/`](../backend/src/permissions/)
et s'applique à :

- `GET /api/categories` et `/:id` — hors périmètre : **404**, pas 403. Un 403
  confirmerait l'existence de ce que le périmètre est censé masquer.
- `GET /api/fields` — une définition de champ décrit la forme d'une catégorie ;
  la servir hors périmètre reviendrait à décrire ce qu'on vient de masquer.
- `GET /api/entries` et `/:id` — sur le chemin SQL comme sur le chemin flou.
  Côté recherche, le périmètre est appliqué **pendant** le classement et non
  après : filtrer les identifiants après la coupe `SEARCH_MAX_RESULTS`
  rétrécirait silencieusement le résultat, le plafond ayant été dépensé sur des
  entrées invisibles.

> **Changement de contrat** : ces quatre routes de lecture étaient
> **anonymes** ; elles exigent désormais un jeton (401 sans en-tête
> `Authorization`). Sans cela le périmètre serait contournable en omettant
> simplement l'en-tête. Le SPA envoyait déjà le jeton sur tous ses appels.
> `GET /api/health` et `GET /api/branding` restent publics — la seconde est lue
> avant l'authentification, pour l'écran de connexion.

---

## 6. Configuration Keycloak requise

À faire **une fois** sur le client `annumica-backend` :

1. Activer **Service Accounts** (`serviceAccountsEnabled`).
2. Assigner au service account les rôles clients `realm-management` :
   `manage-users`, `view-users`, `query-users`, `query-groups`.

Sans ces droits, l'Admin API répond 401/403 et le backend renvoie un **502**
portant précisément la marche à suivre :

> L'application n'a pas les droits requis sur l'IdP. Activer Service Accounts
> sur le client annumica-backend et assigner les rôles realm-management
> (manage-users, view-users, query-users, query-groups).

Le `realm-export.json` versionné dans `auth/keycloak/` contient déjà cette
configuration ainsi que les cinq groupes `annumica-*`.

---

## 7. Caches

| Cache | Portée | Durée | Invalidation |
|---|---|---|---|
| Jeton admin (`client_credentials`) | processus | jusqu'à `expires_in − 30 s` | automatique ; les appels concurrents partagent le même renouvellement en vol |
| Liste des groupes du realm | processus | 60 s | forcée à chaque appel de `listAvailableGroupNames()` |

Aucun cache sur la liste des utilisateurs elle-même, ni côté backend, ni
côté SPA (la page n'utilise pas react-query).

Conséquence en multi-réplicas : chaque pod détient son propre jeton et son
propre cache de groupes. C'est sans effet de bord, ces caches étant en
lecture seule et de courte durée.

---

## 8. Traduction des erreurs

`handleKeycloakError()` ramène chaque échec Admin API à l'équivalent HTTP le
plus proche pour la SPA :

| Keycloak | Annumica | Message |
|---|---|---|
| 404 | 404 | Utilisateur introuvable |
| 409 | 409 | Utilisateur déjà existant |
| 400 | 400 | message d'erreur remonté par Keycloak |
| 401 / 403 | **502** | droits `realm-management` manquants (cf. § 5) |
| autre | 502 | `Erreur Keycloak (<status>): <message>` |

Le choix du **502** pour 401/403 est délibéré : ce n'est pas l'utilisateur
appelant qui manque de droits — il est déjà passé par `requireRoles(ADMIN)` —
mais Annumica qui n'en a pas sur l'IdP. Un 403 renvoyé au navigateur
laisserait croire à un problème de rôle côté opérateur.

Les erreurs de validation Zod (avant tout appel réseau) sortent en 400 avec
le détail par champ.

---

## 9. Décisions structurantes

| Décision | Raison |
|---|---|
| Proxy direct plutôt qu'une table synchronisée | Une copie locale devrait être réconciliée (création hors Annumica, suppression, désactivation, changement de groupe). Sans webhook Keycloak, cela signifie un job périodique et une fenêtre d'incohérence permanente, pour une liste consultée quelques fois par jour. |
| Base admin dérivée de `OIDC_ISSUER_URL` | Une variable de moins à configurer, et surtout aucun risque de la voir pointer vers un realm différent de celui qui émet les jetons. |
| N+1 assumé sur les groupes | L'Admin API ne renvoie pas l'appartenance en ligne. La page est paginée à 20 lignes (100 maximum), le coût reste borné. |
| Cache groupes 60 s, jamais sur les utilisateurs | Les groupes d'un realm bougent très rarement ; les comptes, si. Cacher la liste des comptes ferait réapparaître exactement l'incohérence que l'absence de synchro évite. |
| `users` en base, inutilisée | La table `users` existe toujours dans `db/schema.ts` mais n'est **importée nulle part** : aucun `select`, aucun `insert`. Vestige d'avant le passage à l'Admin API. Elle est créée par les migrations et reste vide. |

---

## 10. Diagnostic

| Symptôme | Cause probable |
|---|---|
| 502 « L'application n'a pas les droits requis sur l'IdP » | Service Accounts désactivé ou rôles `realm-management` non assignés (§ 5) |
| 500 « Cannot derive Keycloak admin URL from issuer … » | `OIDC_ISSUER_URL` ne se termine pas par `/realms/<realm>` |
| Liste vide alors que le realm contient des comptes | Le backend vise un autre realm que celui attendu — vérifier l'issuer |
| Un groupe n'apparaît pas dans le formulaire | Nom ne commençant pas par `annumica-`, ou groupe imbriqué et non de premier niveau |
| Groupe assigné, droits inchangés dans l'application | Normal : les rôles viennent du JWT. Effectif au renouvellement du jeton, ou après reconnexion |
| Écran utilisateurs en erreur alors que le reste fonctionne | Keycloak injoignable — il n'existe aucune copie locale sur laquelle se replier |

---

## 11. Références internes

- `backend/src/services/keycloak-admin.ts` — client Admin API, jeton, caches, CRUD.
- `backend/src/routes/users.ts` — routes, gardes de rôle, traduction des erreurs.
- `backend/src/auth/claims.extractor.ts` — extraction des rôles depuis le JWT.
- `shared/src/types/users.ts` — constantes `ROLES.*` et DTO `AdminUserSummary`.
- `frontend/src/pages/admin-users.tsx` — écran d'administration.
- `auth/keycloak/realm-export.json` — realm de référence (client, mappers, groupes).
- [`docs/AUTH.md`](AUTH.md) — contrat OIDC, flow de connexion, configuration IdP.
