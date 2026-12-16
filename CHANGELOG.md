# Changelog

Toutes les évolutions notables d'Annumica sont consignées ici. Format
inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ;
versions selon [SemVer](https://semver.org/lang/fr/).

## [Unreleased]

### Added

- **Analyse des en-tetes de colonnes telephone a l'import.** Nouvelle fonction
  dediee `parsePhoneColumnHeader`
  ([`contacts.service.ts`](backend/src/imports/contacts.service.ts)) : un
  en-tete de telephone est desormais decompose en jeton de canal + qualifiant,
  insensible a la casse et aux accents.
  - `urgent` / `urgence` et `pnia` sont **enfin reconnus** : ces deux types
    existaient dans le modele (`PHONE_LABELS`) et dans l'editeur manuel, mais
    la detection automatique les faisait tomber sur `professionnel`.
  - Tout mot inconnu restant devient un **mot-cle libre** dans sa forme
    d'origine, et le type bascule sur `autre` : « Tel Astreinte » donne
    `autre` + « Astreinte » (et non plus `professionnel`), « Telephone Standard
    prefecture » donne « Standard prefecture ». C'est le seul emplacement du
    modele capable de porter une expression libre.
  - Un qualifiant explicite l'emporte sur un mot-cle : « Tel pro astreinte »
    reste `professionnel`.
  - Non-regression : les jetons de canal sont tous consommes
    (« Telephone portable »), les nombres nus ignores (« Tel 1 » / « Tel 2 »
    restent deux numeros professionnels, tout comme le suffixe « (2) » pose par
    `normalizeHeaders` sur un en-tete duplique), et les mots structurels
    (`ligne`, `numero`, `contact`…) ne forment pas un mot-cle — sans quoi
    « Ligne fixe » aurait bascule en `autre`.
  - `ImportContactTarget` gagne un `keyword` **optionnel**, ajoute au schema
    Zod de `/preview` et `/execute` — `z.object` supprime les cles inconnues,
    l'oubli aurait ampute le mot-cle en silence. Les `contact_mapping` deja
    enregistres n'en portent pas et retombent sur l'en-tete complet : leur
    resultat est inchange. Aucune migration (colonne `jsonb`).
  - L'assistant d'import affiche le mot-cle retenu sur la ligne de la colonne
    et le conserve tant que la cible reste Telephone/`autre`.
  - 32 tests supplementaires. Documentation :
    [`docs/IMPORT.md`](docs/IMPORT.md) § Type et mot-cle d'un telephone.

- **Verification de doublons par categorie.** Nouvel ecran **Doublons**
  (`/admin/duplicates`, admin ou editor) et nouvelle route
  `GET /api/duplicates?categoryId=…&threshold=…`. Rapport d'audit sur les
  entrees deja en base : il rapproche les entrees d'une MEME categorie qui se
  ressemblent (faute de frappe, abreviation, mots intervertis, accent oublie,
  coordonnee commune), les affiche champ par champ cote a cote, et ne modifie
  rien. L'unicite bloquante reste ce qu'elle etait — le drapeau `unique` d'un
  champ applique par l'import.
  - Detection floue « maison » plutot que Fuse.js : Fuse repond a « quels
    documents ressemblent a CETTE requete » et n'expose aucune comparaison
    deux-a-deux, l'employer supposerait une recherche par entree. Memes
    principes toutefois (accents et casse ignores, tolerance a la faute).
  - Score d'une paire = moyenne ponderee des similarites champ par champ
    (`unique` = poids 3, champ ordinaire = 1, panneau Coordonnees = 1,5),
    calculee sur les seuls champs renseignes **des deux cotes** — une fiche
    moins complete que sa jumelle n'est pas penalisee — puis multipliee par une
    confiance proportionnelle au poids compare. Sans cette confiance, deux
    entrees n'ayant en commun qu'une ville identique obtiendraient 1,0.
  - Normalisation par type (`similarity.ts`) : les 9 derniers chiffres d'un
    telephone (`+33 6 12…` = `06 12…`), le code seul d'un pavillon, l'URL sans
    schema ni `www.`. Types fermes (date, nombre, booleen, liste, telephone) en
    egalite stricte : deux dates a un jour d'ecart ne sont pas un doublon a 90 %.
  - Blocking par index inverse (mot entier, prefixe et suffixe de 4 lettres,
    coordonnee) : le scan tient dans une requete HTTP synchrone la ou les
    n(n-1)/2 paires ne passeraient pas. Limite assumee et documentee.
  - Groupes = composantes connexes, avec le detail des paires conserve : la
    ressemblance n'est pas transitive, `A~B~C` ne fait pas de `A` un doublon
    de `C`.
  - Plafonds valides par Zod (`DUPLICATES_THRESHOLD`, `DUPLICATES_MAX_ENTRIES`,
    `DUPLICATES_MAX_PAIRS`, `DUPLICATES_MAX_GROUPS`), sur le modele des
    variables `SEARCH_*`. Chaque plafond atteint est annonce dans le rapport
    (`skipped`, `truncated`, `omittedGroups`) : une troncature muette ferait
    croire a un examen complet.
  - Aucune migration : le scan est en lecture seule et ne cree aucune colonne.
  - 42 tests sans base (`backend/src/duplicates/__tests__/`), qui fixent des
    comportements et non des scores geles. Documentation :
    [`docs/DUPLICATES.md`](docs/DUPLICATES.md).

- **Niveau de protection (classification d'affichage).** Nouveau reglage dans
  **Personnalisation** : une liste deroulante `Non Protege` /
  `Diffusion Restreinte` / `Secret`, affichee en bandeau centre en haut de
  chaque page.
  - Persistance : colonne `app_settings.protection_level`, donc le **mecanisme
    existant** (`/api/branding` + `BrandingProvider`) — aucun `localStorage`
    ajoute. C'est un reglage d'instance, commun a tous les utilisateurs, pas
    une preference personnelle. DDL idempotent :
    [`deploy/sql/2026-09-08-protection-level.sql`](deploy/sql/2026-09-08-protection-level.sql).
  - Valeurs techniques et libelles separes dans
    [`shared/src/types/branding.ts`](shared/src/types/branding.ts)
    (`PROTECTION_LEVELS`), avec la classe CSS de chaque niveau. Ajouter un
    niveau = une entree la-bas + une regle dans `index.css`.
  - `toProtectionLevel` renormalise toute valeur inconnue vers `NON_PROTEGE` —
    jamais vers un niveau plus restrictif, qui annoncerait une classification
    que personne n'a demandee.
  - Bandeau monte dans `Layout` (et sur `/forbidden`), hors de la zone de
    defilement : visible en permanence sans recouvrir le contenu.
  - Couleurs centralisees en variables CSS, avec variantes claires pour le
    theme sombre (navy tombe a 1,1:1 sur fond sombre). Les teintes demandees
    sont legerement assombries en theme clair pour passer le seuil AA.
  - Mise a jour optimiste : le bandeau change au geste, l'ecriture suit, et
    l'affichage est rembobine si le serveur refuse. 11 tests Vitest.

### Changed

- **Export d'une categorie en CSV ou PDF**, reserve aux roles
  `annumica-admin` et `annumica-editor`.
  - UI : deux boutons distincts dans l'en-tete de l'annuaire, affiches
    uniquement sur une categorie selectionnee (« exporter » n'a pas de sens
    sur la vue toutes categories, qui n'affiche qu'un extrait de chacune) et
    uniquement pour les roles autorises.
  - API : `GET /api/categories/:id/export.csv` et `export.pdf`, derriere
    `authMiddleware` + `requireRoles(ADMIN, EDITOR)`. Le masquage des boutons
    est une commodite d'affichage ; la barriere est cote serveur, les roles
    etant lus dans le claim `groups` du jeton signe par l'IdP et jamais dans
    la requete. Le perimetre par categorie s'applique en plus : un editor
    porteur d'`annumica-user` ne peut pas exporter hors de son perimetre.
  - CSV : format de DONNEES, complet, jamais tronque. Produit par `buildCsv`,
    donc BOM UTF-8, separateur `;` et **neutralisation de l'injection de
    formules** — reexporter des donnees importees sans elle rouvrirait
    exactement le trou que l'import ferme.
  - PDF : format de PRESENTATION (pdfkit). Tableau paysage, hauteur de ligne
    calculee pour ne jamais couper une valeur, en-tete repete a chaque page.
    Plafonne a 2 000 lignes, avec mention explicite EN TETE du document quand
    la troncature s'applique.
  - Telechargements authentifies via `apiFetchBlob` : un lien direct
    n'enverrait pas l'en-tete `Authorization` et se ferait refuser en 401.
  - Nouvelle dependance backend : `pdfkit`. 12 tests Vitest.

- **Perimetre de categories par utilisateur (`annumica-user`).** Un compte
  porteur de ce role ne voit que les categories qui lui ont ete accordees.
  - UI : bloc **Categories accessibles** dans le dialogue de creation /
    modification d'un utilisateur, affiche uniquement quand `annumica-user`
    est coche. Cases a cocher, case globale « Tout selectionner » (avec etat
    indetermine), et validation bloquante : au moins une categorie, message
    d'erreur explicite plutot qu'un bouton grise sans explication.
  - Stockage : nouvelle table `user_category_permissions`. DDL idempotent dans
    [`deploy/sql/2026-09-08-user-category-permissions.sql`](deploy/sql/2026-09-08-user-category-permissions.sql).
  - API : `GET` / `PUT /api/users/:id/categories` (admin). Le `PUT` remplace le
    perimetre en transaction et refuse une liste vide.
  - Application : [`backend/src/permissions/`](backend/src/permissions/) filtre
    `GET /api/categories`, `/api/fields`, `/api/entries` et leurs variantes
    `/:id`. Hors perimetre la reponse est **404** et non 403 — un 403
    confirmerait l'existence de ce que le perimetre masque. Cote recherche
    floue, le perimetre est applique PENDANT le classement, pas apres, sinon
    le plafond `SEARCH_MAX_RESULTS` serait depense sur des entrees invisibles.
  - **Fail-closed** : un compte `annumica-user` sans aucune ligne de permission
    ne voit rien. Les comptes crees avant cette table perdent donc l'acces tant
    qu'un administrateur ne leur a pas defini de perimetre ; la reprise en masse
    est documentee a la fin du script SQL.
  - Regle unique (`isCategoryScoped`) partagee par l'API et le SPA dans
    [`shared/src/types/permissions.ts`](shared/src/types/permissions.ts), pour
    que les deux ne puissent pas diverger. 11 tests Vitest.
  - Documentation : [`docs/USERS.md`](docs/USERS.md) section 5.

- **Recherche floue des entrees (Fuse.js).** `GET /api/entries?search=`
  ne traduit plus la requete en `ILIKE '%terme%'` mais la classe par
  pertinence via un index [Fuse.js](https://fusejs.io) 7 construit en memoire.
  Concretement : tolerance aux fautes de frappe (`marsielle` trouve
  `Marseille`), aux accents (`peron` trouve `Peron` accentue), classement par
  pertinence au lieu de `created_at`, et surtout des mots supplementaires qui
  **restreignent** au lieu de ne rien trouver (`capitaine marseille` matche
  les deux termes, dans n'importe quel ordre).
  - Backend : nouveau module [`backend/src/search/`](backend/src/search/)
    (`config.ts` valide par Zod, `fuzzy.ts` pur et teste, `entries.index.ts`
    pour le cache d'index). 28 tests Vitest.
  - Frontend : [`frontend/src/lib/fuzzy.ts`](frontend/src/lib/fuzzy.ts),
    hooks memoises et composant `Highlight`. L'autocompletion reclasse
    localement la derniere page recue entre deux requetes deboucees, et les
    caracteres correspondants sont surlignes dans le menu deroulant comme
    dans le tableau de l'annuaire.
  - Six variables `SEARCH_*` optionnelles, validees au demarrage.
    `SEARCH_FUZZY_ENABLED=false` restaure integralement le comportement SQL.
  - Documentation : [`docs/SEARCH.md`](docs/SEARCH.md).

### Fixed

- **Coherence des chiffres de l'ecran Utilisateurs.** Audit complet des
  nombres affiches et de leurs sources ; cinq divergences corrigees.
  - Le filtre **Actifs / Desactives** etait applique sur les 20 lignes de la
    page courante alors que `total` venait de `/users/count`, qui l'ignore :
    le pied annoncait un total sans rapport avec le tableau, et la pagination
    proposait des pages vides. Le filtre part desormais au serveur.
    Il n'utilise **pas** le parametre `enabled` de Keycloak : le passer fait
    basculer l'Admin API sur une autre requete qui inclut les comptes de
    service (verifie sur Keycloak 23.0.7 — `/users` renvoie 5 comptes,
    `/users?enabled=true` en renvoie 6). `listUsers` balaie donc la liste par
    defaut, filtre et pagine en memoire, et renvoie un total exact.
  - La **creation** inserait une 21e ligne dans une page de 20 et incrementait
    le total sans recharger ; le meme compte pouvait reapparaitre en page
    suivante. Rechargement de la page 1 a la place.
  - La **suppression** laissait un trou (19 lignes sur 20) et le compte qui
    aurait du remonter de la page suivante n'apparaissait jamais. Rechargement,
    avec retour a la page precedente quand la page se vide.
  - Le **compteur** n'etait affiche qu'au-dela d'une page (`totalPages > 1`) :
    invisible en dessous de 21 comptes, donc present uniquement la ou il etait
    faux. Il est desormais toujours affiche, et precise le filtre applique
    (« 3 comptes actifs »).
  - **Perte de donnees** : le formulaire ne coche que les groupes `annumica-*`,
    et `syncUserGroups` retirait toute appartenance absente de la liste
    soumise. Modifier un simple prenom sortait donc l'utilisateur de tous ses
    autres groupes Keycloak (federation LDAP, autres applications du realm),
    et le nombre de badges de roles baissait sans que personne l'ait demande.
    La synchronisation est maintenant bornee aux groupes geres
    (`isManagedGroup`), dans les deux sens : ni ajout ni retrait hors
    `annumica-*`.

### Changed (BREAKING)

- **Les routes de lecture exigent desormais un jeton.**
  `GET /api/categories` (et `/:id`), `GET /api/fields`, `GET /api/entries`
  (et `/:id`) etaient anonymes ; elles repondent maintenant 401 sans en-tete
  `Authorization`. C'est la condition du perimetre par categorie : sans savoir
  qui appelle, le filtrage serait contournable en omettant simplement
  l'en-tete. Le SPA envoyait deja le jeton sur tous ses appels, aucun
  changement cote client. `GET /api/health` et `GET /api/branding` restent
  publics — la seconde est lue avant l'authentification, pour l'ecran de
  connexion.

### Changed

- **`GET /api/entries?search=` : deux changements de semantique** quand la
  recherche floue s'applique. `data` est trie par pertinence et non plus par
  `created_at` (`sortOrder` est donc sans effet sur une requete avec
  `search=`), et `total` compte les correspondances pertinentes, plafonnees a
  `SEARCH_MAX_RESULTS`, la ou il comptait les lignes contenant la
  sous-chaine. La forme de la reponse est inchangee. Les filtres
  `filter_<fieldId>` restent traites en SQL.

### Removed

- **Support Authentik retiré du périmètre projet.** Le contrat OIDC
  reste générique (n'importe quel IdP conformant fonctionne), mais on ne
  livre plus la stack Authentik clé en main. Concrètement :
  - Supprimés : `auth/authentik/`, `deploy/env.authentik.example`,
    `deploy/config.authentik.js`, `tests/e2e/support/global-setup-authentik.ts`.
  - Nettoyés : 4 services `authentik-*` retirés de [`docker/docker-compose.yml`](docker/docker-compose.yml),
    project `authentik` retiré de Playwright, helper `fillAuthentik`
    retiré de `tests/e2e/support/login.ts`, scripts npm
    `test:e2e:authentik` supprimés.
  - Documentation : tableau de correspondance KC↔AK remplacé par une
    table mono-colonne Keycloak dans [`docs/AUTH.md`](docs/AUTH.md),
    sections "Bascule Keycloak ↔ Authentik" supprimées des READMEs.

### Changed (BREAKING — refonte initiale de l'authentification)

- **Authentification refondue pour la portabilité OIDC.** Annumica est
  désormais conforme à un contrat OIDC normalisé, validé sur Keycloak
  (et tout IdP OIDC conformant par extension), sans aucune modification
  de code applicatif au moment de la bascule.
  - Backend : nouveau module [`backend/src/auth/`](backend/src/auth/) basé sur
    `openid-client` v6 (Discovery dynamique) + `jose` (vérification JWT
    via JWKS distant, RS256 only). Validation Zod stricte de la config au
    démarrage : le serveur refuse de booter sur une config invalide.
  - Frontend : nouveau module [`frontend/src/auth/`](frontend/src/auth/) basé sur
    `react-oidc-context` + `oidc-client-ts` v3, PKCE S256, refresh token
    rotation, tokens stockés en mémoire (pas de `localStorage`).
  - Configuration runtime : le frontend lit sa config depuis
    `window.__ANNUMICA_CONFIG__` (servi par
    [`frontend/public/config.js`](frontend/public/config.js)) — plus aucune
    variable `VITE_*` liée à l'authentification. Changer d'IdP ne demande
    plus de rebuild.
- **Rôles renommés.** Les anciennes valeurs `admin` / `editor` / `viewer`
  deviennent `annumica-admin` / `annumica-editor` / `annumica-user` /
  `annumica-readonly`, alignées sur les groupes IdP. Constantes exposées
  par [`shared/src/types/users.ts`](shared/src/types/users.ts) sous
  `ROLES.{ADMIN,EDITOR,USER,READONLY}`.
- **Endpoint `/api/users`.** Le backend ne contacte plus l'Admin API de
  Keycloak (non portable). L'endpoint retourne désormais uniquement
  l'utilisateur courant déduit du JWT ; la page
  [`/admin/users`](frontend/src/pages/admin-users.tsx) est mise à jour en
  conséquence.

### Added

- Module backend [`auth/`](backend/src/auth/) : `oidc.config.ts` (schéma
  Zod), `oidc.service.ts` (Discovery), `claims.extractor.ts` (helper
  pointé), `jwt.verifier.ts` (JWKS distant + cache), `middleware.ts`,
  `rbac.ts`, `index.ts` (surface publique restreinte).
- Module frontend [`auth/`](frontend/src/auth/) : `runtime-config.ts`,
  `user-manager.ts`, `AuthProvider.tsx`, `useAnnumicaUser.ts`,
  `ProtectedRoute.tsx`, `api-client.ts`, `get-nested-claim.ts`,
  `index.ts`.
- Tests Vitest backend : 27 tests couvrant l'extraction de claims, la
  configuration et le RBAC ([`backend/src/auth/__tests__/`](backend/src/auth/__tests__/)).
- Tests e2e Playwright [`tests/e2e/`](tests/e2e/) : login Keycloak,
  vérifications RBAC admin/readonly et signature RS256 de l'issuer.
- Logger backend [`pino`](backend/src/lib/logger.ts) (avec
  `pino-pretty` en dev) — élimination des `console.log` du chemin auth.
- Page [`/forbidden`](frontend/src/pages/forbidden.tsx).
- Configuration IdP versionnée :
  - [`auth/keycloak/realm-export.json`](auth/keycloak/realm-export.json)
    (realm `annumica`, mapper Group Membership exposant `groups` à plat).
- Templates de déploiement [`deploy/`](deploy/) : deux `env.*.example`
  et deux `config.*.js` (Keycloak, IdP externe).
- Stack Docker Compose modulaire : profil `keycloak`
  ([`docker/docker-compose.yml`](docker/docker-compose.yml)), Dockerfiles
  workspace-aware, [`.dockerignore`](.dockerignore).
- Documentation : [`README.md`](README.md), [`docs/AUTH.md`](docs/AUTH.md),
  [`auth/README.md`](auth/README.md) et README spécifiques par fournisseur.

### Removed

- `keycloak-js` (dépendance frontend).
- `jsonwebtoken`, `@types/jsonwebtoken`, `jwks-rsa` (dépendances backend).
- [`frontend/src/lib/keycloak.ts`](frontend/src/lib/) — remplacé par
  `frontend/src/auth/user-manager.ts`.
- `frontend/src/contexts/auth-context.tsx` — remplacé par
  `frontend/src/auth/AuthProvider.tsx` + `useAnnumicaUser.ts`.
- `backend/src/middleware/auth.ts` — remplacé par
  `backend/src/auth/middleware.ts` + `rbac.ts`.
- Fallback `DEV_USER` admin sans authentification (faille identifiée
  pendant l'inventaire — l'app simulait un compte admin si Keycloak
  était indisponible).
- Variables d'environnement frontend `VITE_KEYCLOAK_*` (la config OIDC
  est désormais runtime, pas build-time).

### Security

- Algorithme JWT durci : RS256 imposé côté backend, autres algorithmes
  rejetés.
- `iss` et `aud` vérifiés systématiquement.
- Tokens (access + refresh) stockés en mémoire volatile côté SPA
  (`InMemoryWebStorage`), pas de localStorage — limite l'impact d'un XSS.
- PKCE S256 forcé sur le client public, par configuration côté IdP
  ET par le client `oidc-client-ts`.
- `monitorSession: false` côté SPA : pas d'iframe SSO périodique.

### Migration

Procédure complète et tests de validation post-bascule dans
[`docs/AUTH.md`](docs/AUTH.md). Plan détaillé du refactoring dans
[`MIGRATION_PLAN.md`](MIGRATION_PLAN.md).
