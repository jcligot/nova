# Déploiement Annumica sur k3s avec Helm

Ce chart Helm déploie toute la stack Annumica (backend Node.js + frontend
React/nginx) sur un cluster **k3s**, ingress **Traefik** par défaut. C'est
l'équivalent paramétrable des manifestes bruts de [`../manifests/`](../manifests/) :
mêmes objets (Deployments, Services, ConfigMaps, Secret, Job de migration,
Ingress), mais pilotés par un unique fichier `values.yaml`.

> **Pourquoi Helm plutôt que `kubectl apply -k` ?**
> Un seul point de configuration (`values.yaml`), bascule d'IdP / de tag
> d'image sans éditer de YAML, migration de schéma jouée **automatiquement**
> avant chaque upgrade (hook Helm), et rollback en une commande
> (`helm rollback`).

---

## Sommaire

1. [Pré-requis](#1-pré-requis)
2. [Structure du chart](#2-structure-du-chart)
3. [Construire et pousser les images](#3-construire-et-pousser-les-images)
4. [Configurer ses values](#4-configurer-ses-values)
5. [Installer / mettre à jour](#5-installer--mettre-à-jour)
6. [Vérification post-déploiement](#6-vérification-post-déploiement)
7. [Bascule d'IdP et changements de config](#7-bascule-didp-et-changements-de-config)
8. [Rollback](#8-rollback)
9. [Désinstaller](#9-désinstaller)
10. [Référence des values](#10-référence-des-values)
11. [Diagnostic](#11-diagnostic)

---

## 1. Pré-requis

| Outil | Vérifier | Où |
|---|---|---|
| Un cluster **k3s** ≥ 1.28 | `kubectl get nodes` | serveur |
| **kubectl** configuré sur ce cluster | `kubectl cluster-info` | poste/admin |
| **Helm** ≥ 3.12 | `helm version` | poste/admin |
| **Docker** (pour bâtir les images) | `docker version` | serveur de build |
| Accès réseau cluster → **Keycloak** et **PostgreSQL** | — | infra |

Installer Helm si besoin :

```bash
# Linux / macOS
curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
# Windows (PowerShell)
winget install Helm.Helm
```

> Le `kubeconfig` de k3s est dans `/etc/rancher/k3s/k3s.yaml` sur le nœud.
> Copie-le sur ton poste (en remplaçant `127.0.0.1` par l'IP du nœud) et
> exporte `KUBECONFIG=...` avant de lancer Helm.

---

## 2. Structure du chart

```
deploy/k3s/helm/
├── README.md                  ← ce tutoriel
└── annumica/
    ├── Chart.yaml             métadonnées (version chart + appVersion)
    ├── values.yaml            valeurs par défaut (TOUTE la config est ici)
    ├── values.lan.yaml        exemple de surcharge LAN/air-gap (HTTP plat)
    ├── .helmignore
    └── templates/
        ├── _helpers.tpl              fonctions (nom image, labels…)
        ├── backend-config.yaml       ConfigMap + Secret backend
        ├── backend.yaml              Deployment + Service backend
        ├── backend-migrate-job.yaml  Job drizzle-kit (hook pre-install/upgrade)
        ├── frontend-config.yaml      ConfigMap config.js runtime
        ├── frontend.yaml             Deployment + Service frontend
        ├── ingress.yaml              Ingress Traefik (optionnel)
        └── NOTES.txt                 message post-install
```

---

## 3. Construire et pousser les images

Identique au workflow manifests — Helm ne fait que **référencer** des images
déjà présentes dans un registre (ou dans le containerd local de k3s).

Depuis la racine du dépôt, sur le serveur de build :

```bash
# Build + push vers Zot, tag = SHA court + latest
./deploy/k3s/build-and-push.sh zot.airgap.lan 1.0.0
```

Cela produit :

- `zot.airgap.lan/annumica/backend:1.0.0`
- `zot.airgap.lan/annumica/frontend:1.0.0`

> Ces noms correspondent aux valeurs par défaut du chart
> (`image.registry` = `zot.airgap.lan`, `backend.image.repository` =
> `annumica/backend`). Si ton registre/chemin diffère, ajuste les values
> (§4) ou les Dockerfiles.

**Registre privé (Zot, etc.)** — crée le pull secret une fois :

```bash
kubectl create namespace annumica
kubectl -n annumica create secret docker-registry zot-pull \
  --docker-server=zot.airgap.lan \
  --docker-username='annumica-ci' \
  --docker-password='<TOKEN_ZOT>'
```

Puis référence-le via `imagePullSecrets` dans tes values (déjà fait dans
`values.lan.yaml`).

---

## 4. Configurer ses values

**Ne modifie pas `values.yaml` directement.** Crée plutôt un fichier de
surcharge versionné séparément (ou chiffré), p. ex. `values.prod.yaml`.
Tout le reste hérite des défauts.

Exemple minimal pour une cible LAN en HTTP plat — c'est exactement
[`annumica/values.lan.yaml`](annumica/values.lan.yaml) :

```yaml
image:
  registry: zot.airgap.lan
  tag: "1.0.0"

imagePullSecrets:
  - name: zot-pull

backend:
  config:
    OIDC_ISSUER_URL: "http://192.168.1.176:9080/realms/annumica"
  secrets:
    OIDC_CLIENT_SECRET: "annumica-dev-secret"
    DATABASE_URL: "postgresql://annumica_user:Annumica*29200@192.168.1.176:5633/annumica"

frontend:
  runtimeConfig:
    oidcAuthority: "http://192.168.1.176:9080/realms/annumica"

ingress:
  host: annumica.airgap.lan
  tls:
    enabled: false        # HTTP plat, pas de certificat
```

> **Secrets en clair.** Pour démarrer vite, `backend.secrets` est inline.
> En production, ne versionne PAS le secret : crée un Secret hors-chart
> (Sealed Secrets / External Secrets / SOPS) avec les clés
> `OIDC_CLIENT_SECRET` et `DATABASE_URL`, puis pointe le chart dessus avec
> `existingSecret: mon-secret`.

Vérifie le rendu **avant** d'appliquer (ne touche pas le cluster) :

```bash
helm template annumica deploy/k3s/helm/annumica \
  -f deploy/k3s/helm/annumica/values.lan.yaml | less
```

---

## 5. Installer / mettre à jour

Une seule commande, idempotente (installe si absent, met à jour sinon) :

```bash
helm upgrade --install annumica deploy/k3s/helm/annumica \
  --namespace annumica --create-namespace \
  -f deploy/k3s/helm/annumica/values.lan.yaml
```

Ce qui se passe dans l'ordre :

1. **Hook `pre-install`/`pre-upgrade`** → le Job `annumica-db-migrate`
   exécute `drizzle-kit push` (idempotent). Helm **attend** sa réussite
   avant de continuer.
2. ConfigMaps, Secret, Deployments, Services et Ingress sont appliqués.
3. Le message [`NOTES.txt`](annumica/templates/NOTES.txt) s'affiche avec
   l'URL d'accès.

Pour changer juste le tag d'image (nouveau build) :

```bash
helm upgrade annumica deploy/k3s/helm/annumica \
  -n annumica -f deploy/k3s/helm/annumica/values.lan.yaml \
  --set image.tag=1.1.0
```

> **Pas d'ingress ?** Mets `ingress.enabled=false` et teste via
> `kubectl -n annumica port-forward svc/annumica-frontend 8080:80`.

---

## 6. Vérification post-déploiement

```bash
# État global
kubectl -n annumica get pods,svc,ingress

# Migration de schéma — doit être Completed
kubectl -n annumica get jobs
kubectl -n annumica logs job/annumica-db-migrate

# Logs backend (vérif amorçage OIDC : discovery + JWKS)
kubectl -n annumica logs deploy/annumica-backend

# Santé applicative depuis le cluster
kubectl -n annumica exec deploy/annumica-backend -- wget -qO- http://127.0.0.1:4001/api/health
```

Accès navigateur : `http://annumica.airgap.lan/` (mappe le hostname vers
l'IP du nœud k3s via DNS ou `/etc/hosts`). Connexion avec un compte de
l'IdP ; les rôles viennent des groupes Keycloak (`annumica-admin`, etc.).

---

## 7. Bascule d'IdP et changements de config

Aucun rebuild d'image. Édite les values puis `helm upgrade` :

- **Backend** (issuer, client, claims) → bloc `backend.config` / `backend.secrets`.
- **Frontend** (authority, clientId, scopes) → bloc `frontend.runtimeConfig`.

Le chart pose une annotation `checksum/config` sur les pods : un changement
de ConfigMap/Secret **déclenche automatiquement un rollout** des
Deployments concernés. Pas besoin de `rollout restart` manuel.

```bash
helm upgrade annumica deploy/k3s/helm/annumica \
  -n annumica -f deploy/k3s/helm/annumica/values.prod.yaml
kubectl -n annumica rollout status deploy/annumica-frontend
```

> Pour passer en `NODE_ENV=production`, mets d'abord Keycloak derrière TLS
> (le backend refuse un issuer non-HTTPS en prod), puis change
> `backend.config.NODE_ENV` et `ingress.tls.enabled=true`.

---

## 8. Rollback

```bash
helm history annumica -n annumica          # liste des révisions
helm rollback annumica 1 -n annumica       # revient à la révision 1
```

---

## 9. Désinstaller

```bash
helm uninstall annumica -n annumica
kubectl delete namespace annumica          # supprime aussi les secrets créés à la main
```

> La base PostgreSQL est **externe** au cluster : `helm uninstall` ne
> supprime aucune donnée applicative.

---

## 10. Référence des values

| Clé | Défaut | Rôle |
|---|---|---|
| `image.registry` | `""` | Préfixe registre commun (vide = image locale containerd) |
| `image.tag` | `""` | Tag commun (défaut = `Chart.appVersion`) |
| `image.pullPolicy` | `IfNotPresent` | Politique de pull |
| `imagePullSecrets` | `[]` | Secrets de pull registre privé |
| `existingSecret` | `""` | Si défini, utilise ce Secret au lieu d'en émettre un |
| `backend.replicas` | `2` | Répliques backend |
| `backend.config.*` | cf. values | Env non sensibles (ConfigMap) |
| `backend.secrets.*` | cf. values | Env sensibles (Secret) — `OIDC_CLIENT_SECRET`, `DATABASE_URL` |
| `backend.resources` | 50m/128Mi → 500m/512Mi | Requests/limits |
| `migrate.enabled` | `true` | Active le Job de migration (hook) |
| `frontend.replicas` | `2` | Répliques frontend |
| `frontend.runtimeConfig.*` | cf. values | Génère `config.js` (authority, clientId, scopes…) |
| `frontend.resources` | 10m/16Mi → 100m/64Mi | Requests/limits |
| `ingress.enabled` | `true` | Crée l'Ingress Traefik |
| `ingress.host` | `annumica.airgap.lan` | Hostname public |
| `ingress.tls.enabled` | `true` | Active TLS (Secret `ingress.tls.secretName`) |

Liste exhaustive et commentée : [`annumica/values.yaml`](annumica/values.yaml).

---

## 11. Diagnostic

| Symptôme | Piste |
|---|---|
| `ImagePullBackOff` | Registre/tag faux (`image.registry`, `image.tag`) ou `imagePullSecrets` manquant. `kubectl -n annumica describe pod <pod>`. |
| Job migrate en `BackoffLimitExceeded` | `DATABASE_URL` incorrect ou base injoignable. `kubectl -n annumica logs job/annumica-db-migrate`. |
| Backend `CrashLoopBackOff` au boot | OIDC discovery échoue (issuer injoignable) ou variable obligatoire manquante. Voir logs : message Zod explicite. |
| Backend refuse de démarrer en prod | Issuer en HTTP plat + `NODE_ENV=production`. Repasse en `development` ou mets Keycloak en HTTPS. |
| 404 / 502 via l'ingress | Hostname non résolu vers le nœud, ou `ingress.host` ≠ DNS. `kubectl -n annumica describe ingress annumica`. |
| Login OK mais accès refusés | Groupes Keycloak ≠ rôles attendus (`annumica-admin/editor/user/readonly`). |
| Config changée mais pas prise | Vérifie le rollout : `kubectl -n annumica rollout status deploy/annumica-backend`. |

Commandes utiles :

```bash
helm get values annumica -n annumica        # values effectives appliquées
helm get manifest annumica -n annumica      # YAML réellement déployé
kubectl -n annumica get events --sort-by=.lastTimestamp | tail -20
```
