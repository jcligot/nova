# `auth/` — configuration IdP versionnée

Ce dossier embarque la **configuration Keycloak** consommée par Annumica.
L'application respecte un contrat OIDC normalisé (cf.
[`docs/AUTH.md`](../docs/AUTH.md)) — le code reste portable vers tout IdP
conformant (Auth0, Azure AD, Zitadel, …), mais seul Keycloak est
provisionné clé-en-main par ce dépôt.

```
auth/
├── README.md                       # ce fichier
└── keycloak/
    ├── realm-export.json           # realm `annumica` complet
    └── README.md                   # procédure d'import / export
```

---

## Le contrat en 5 points

1. **Issuer.** Annumica découvre les endpoints via
   `${OIDC_ISSUER_URL}/.well-known/openid-configuration`. Aucune URL
   d'endpoint n'est codée en dur dans l'application.
2. **Algorithme.** RS256 obligatoire, vérifié via le JWKS distant publié
   par l'issuer (cooldown 30 s, TTL 10 min).
3. **Audience.** Égale à `OIDC_CLIENT_ID` côté backend par défaut, soit
   `annumica-backend`. Le mapper Audience côté `annumica-frontend` inscrit
   bien cette valeur dans l'`aud` des tokens d'accès émis pour la SPA.
4. **Claim de rôles.** Tableau plat de chaînes nommé `groups` par défaut.
   Le chemin est configurable via `OIDC_CLAIM_ROLES` (rétro-compatibilité
   `realm_access.roles` possible mais déconseillée).
5. **Groupes.** Quatre valeurs littérales — strictement les valeurs des
   constantes [`ROLES.*`](../shared/src/types/users.ts) :
   - `annumica-admin`
   - `annumica-editor`
   - `annumica-user`
   - `annumica-readonly`

---

## Bascule vers un autre IdP

Aucun rebuild côté code applicatif. Trois fichiers à toucher :

| Côté | Fichier | Source de référence |
|---|---|---|
| Backend | `backend/.env` (ou `.env` racine) | `deploy/env.keycloak.example` ou `deploy/env.external.example` |
| Frontend | `frontend/public/config.js` | `deploy/config.keycloak.js` ou `deploy/config.external.js` |
| IdP | la stack Docker / votre IdP | `auth/keycloak/realm-export.json` (référence des exigences à reproduire) |

Procédure pas-à-pas dans [`docs/AUTH.md`](../docs/AUTH.md) §7.

---

## Quand modifier ces fichiers ?

- **Toujours** quand on ajoute, retire ou renomme un groupe applicatif.
- **Toujours** quand on change la durée de vie d'un access token / d'une
  session (à garder synchronisée avec l'IdP cible).
- **Jamais** pour ajouter un endpoint applicatif : ces fichiers n'ont rien
  à dire sur les routes d'Annumica — la séparation est nette.

Toute modification effectuée *via l'UI* Keycloak doit être réexportée et
re-versionnée ici (procédure détaillée dans
[`keycloak/README.md`](keycloak/README.md) §4).
