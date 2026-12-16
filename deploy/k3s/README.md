# Déploiement Annumica sur k3s

Ce tutoriel déploie Annumica (backend Node.js + frontend React) sur un
cluster **k3s**. Il couvre tout le chemin : build des images de production,
push sur un registre, application des manifestes, exposition via Traefik
(ingress par défaut de k3s), TLS, mises à jour, et diagnostic.

> **Pré-requis matériel.** Un nœud k3s ≥ 1.28 (`k3s --version` pour vérifier),
> un poste avec Docker installé pour construire les images, accès réseau du
> cluster vers ton IdP (Keycloak) et ta base PostgreSQL.

---

## Sommaire

1. [Architecture cible](#1-architecture-cible)
2. [Pré-requis et choix d'infrastructure](#2-pré-requis-et-choix-dinfrastructure)
3. [Construire les images](#3-construire-les-images)
4. [Pousser les images dans un registre](#4-pousser-les-images-dans-un-registre)
5. [Préparer les manifestes Kubernetes](#5-préparer-les-manifestes-kubernetes)
6. [Configurer le backend (secrets + ConfigMap)](#6-configurer-le-backend-secrets--configmap)
7. [Configurer le frontend (runtime config)](#7-configurer-le-frontend-runtime-config)
8. [Appliquer la stack](#8-appliquer-la-stack)
9. [Migrer la base de données](#9-migrer-la-base-de-données)
10. [Exposer via Ingress + TLS](#10-exposer-via-ingress--tls)
11. [Vérification post-déploiement](#11-vérification-post-déploiement)
12. [Mises à jour et rollback](#12-mises-à-jour-et-rollback)
13. [Diagnostic](#13-diagnostic)

---

## 1. Architecture cible

```
                ┌──────────────────────────────────────────┐
                │  Internet ou LAN                          │
                └───────────────────┬──────────────────────┘
                                    │ HTTPS  https://annumica.example.com
                                    ▼
                ┌──────────────────────────────────────────┐
                │  Traefik Ingress (intégré à k3s)          │
                │     ─ Termine TLS                         │
                │     ─ Route / → Service annumica-frontend │
                └───────────────────┬──────────────────────┘
                                    │ HTTP/80
                                    ▼
                ┌──────────────────────────────────────────┐
                │  Service annumica-frontend (ClusterIP)    │
                │     ─ 2 répliques nginx                   │
                │     ─ Sert le bundle React + /config.js   │
                │     ─ Proxy /api/* → backend              │
                └───────────────────┬──────────────────────┘
                                    │ HTTP/4001 (cluster)
                                    ▼
                ┌──────────────────────────────────────────┐
                │  Service annumica-backend (ClusterIP)     │
                │     ─ 2 répliques Node.js                 │
                │     ─ Vérification JWT via JWKS distant   │
                └──────────┬─────────────────┬─────────────┘
                           │                 │
                           ▼                 ▼
                ┌────────────────┐   ┌──────────────────┐
                │ PostgreSQL     │   │ Keycloak         │
                │ (externe ou    │   │ (externe ou      │
                │  in-cluster)   │   │  in-cluster)     │
                └────────────────┘   └──────────────────┘
```

- Le **frontend** ne reçoit jamais le token : il l'obtient directement de
  Keycloak via le flow Authorization Code + PKCE (cf. [`docs/AUTH.md`](../../docs/AUTH.md)).
- Le **backend** valide chaque requête API contre le JWKS de l'issuer.
- Le `config.js` du frontend est servi par nginx depuis une ConfigMap montée
  — pour changer d'IdP, on édite la ConfigMap et on relance les pods
  frontend, **sans rebuild**.

---

## 2. Pré-requis et choix d'infrastructure

### 2.1 Outillage poste de dev

```bash
# Sur ta machine de build (Linux ou WSL recommandé)
docker --version          # 20+
kubectl version --client  # 1.28+
kustomize version         # 5+, optionnel mais pratique
```

Optionnel mais conseillé :

```bash
sudo curl -fsSL -o /usr/local/bin/kustomize https://github.com/kubernetes-sigs/kustomize/releases/latest/download/kustomize-linux-amd64
sudo chmod +x /usr/local/bin/kustomize
```

### 2.2 Accès au cluster k3s

Récupère le kubeconfig depuis le serveur k3s :

```bash
ssh root@<noeud-k3s> "cat /etc/rancher/k3s/k3s.yaml" | \
  sed "s/127.0.0.1/<IP-du-noeud>/" > ~/.kube/annumica.kubeconfig

export KUBECONFIG=~/.kube/annumica.kubeconfig
kubectl get nodes      # doit lister le(s) noeud(s) k3s
```

### 2.3 PostgreSQL et Keycloak

Choisis **avant le déploiement** :

| Composant | Variante "externe" (recommandé) | Variante "in-cluster" |
|---|---|---|
| **PostgreSQL** | DB que tu pilotes déjà (ex. `postgresql://annumica:…@192.168.1.176:5633/annumica`). Sécurité du backup à ta charge. | Déployer un Postgres dans le cluster (StatefulSet + PVC). Adapté seulement pour dev/preview. |
| **Keycloak** | Instance existante (notre exemple : `http://192.168.1.176:9080`). Réutilise [`auth/keycloak/realm-export.json`](../../auth/keycloak/realm-export.json). | Helm chart `bitnami/keycloak`. Plus complexe à opérer ; à privilégier seulement si k3s est isolé du reste du SI. |

Le tuto qui suit suppose **PostgreSQL + Keycloak externes**. Les
adaptations in-cluster sont signalées par 📌.

### 2.4 Registre d'images

Choisis un registre joignable depuis le cluster :

- **Registry privé interne** (`registry.internal.example.com`). Auth via Secret Docker.
- **GitHub Container Registry** (`ghcr.io/<org>/<repo>`).
- **Docker Hub** (`docker.io/<user>`).
- Pour un test rapide sur un cluster mono-nœud : `k3s ctr images import`
  (cf. §4 variante "sans registre").

Dans ce qui suit, `REGISTRY` désigne ton registre (ex. `ghcr.io/votre-org`).

---

## 3. Construire les images

Les Dockerfiles de production sont dans ce dossier :

- [`Dockerfile.backend`](Dockerfile.backend) — Node 20 alpine, multi-stage, image finale ~150 Mo.
- [`Dockerfile.frontend`](Dockerfile.frontend) — nginx alpine, multi-stage, image finale ~50 Mo.

**Le contexte de build est la racine du dépôt**, pas le sous-dossier — c'est requis pour résoudre `@annumica/shared` à travers les workspaces npm.

```bash
cd <racine-du-depot>     # d:/dev/annumica/ ou ~/dev/annumica/

# Définir une fois pour toutes
REGISTRY=ghcr.io/votre-org
TAG=$(git rev-parse --short HEAD)    # ou "0.1.0", ou "latest"

# Backend
docker build \
  -f deploy/k3s/Dockerfile.backend \
  -t $REGISTRY/annumica-backend:$TAG \
  -t $REGISTRY/annumica-backend:latest \
  .

# Frontend
docker build \
  -f deploy/k3s/Dockerfile.frontend \
  -t $REGISTRY/annumica-frontend:$TAG \
  -t $REGISTRY/annumica-frontend:latest \
  .
```

Test local rapide :

```bash
docker run --rm -p 4001:4001 \
  -e OIDC_ISSUER_URL=http://192.168.1.176:9080/realms/annumica \
  -e OIDC_CLIENT_ID=annumica-backend \
  -e OIDC_CLIENT_SECRET=annumica-dev-secret \
  -e DATABASE_URL=postgresql://… \
  $REGISTRY/annumica-backend:$TAG

# Dans un autre terminal
curl -s http://localhost:4001/api/health
# {"status":"ok","timestamp":"…"}
```

---

## 4. Pousser les images dans un registre

### 4.1 Variante "registry classique"

```bash
docker login $REGISTRY                                 # une seule fois
docker push $REGISTRY/annumica-backend:$TAG
docker push $REGISTRY/annumica-backend:latest
docker push $REGISTRY/annumica-frontend:$TAG
docker push $REGISTRY/annumica-frontend:latest
```

Si le registre est **privé**, il faut un Secret de type `kubernetes.io/dockerconfigjson` dans le namespace `annumica` :

```bash
kubectl create namespace annumica
kubectl -n annumica create secret docker-registry regcred \
  --docker-server=$REGISTRY \
  --docker-username='<user>' \
  --docker-password='<token>' \
  --docker-email='ops@example.com'
```

Puis ajoute dans les Deployments (`spec.template.spec.imagePullSecrets`) :
```yaml
imagePullSecrets:
  - name: regcred
```

### 4.2 Variante "sans registre" (cluster mono-nœud)

Quand le cluster k3s tourne sur ta box de build, on peut importer
directement dans containerd :

```bash
docker save $REGISTRY/annumica-backend:$TAG -o /tmp/backend.tar
docker save $REGISTRY/annumica-frontend:$TAG -o /tmp/frontend.tar
sudo k3s ctr images import /tmp/backend.tar
sudo k3s ctr images import /tmp/frontend.tar
sudo k3s ctr images ls | grep annumica
```

Dans ce cas l'`imagePullPolicy` doit être `IfNotPresent` (déjà le cas dans nos manifestes).

---

## 5. Préparer les manifestes Kubernetes

Tout est dans [`deploy/k3s/manifests/`](manifests/) :

| Fichier | Contenu |
|---|---|
| `00-namespace.yaml` | Namespace `annumica` |
| `10-backend-config.yaml` | ConfigMap (env non secrets) + Secret (OIDC client secret, DB URL) |
| `11-backend.yaml` | Deployment + Service backend |
| `12-backend-migrate.yaml` | Job one-shot `drizzle-kit push` pour appliquer le schéma DB |
| `20-frontend-config.yaml` | ConfigMap contenant `config.js` (config runtime) |
| `21-frontend.yaml` | Deployment + Service frontend (nginx) |
| `30-ingress.yaml` | Ingress Traefik avec TLS |
| `kustomization.yaml` | Manifest Kustomize pour `kubectl apply -k` |

Avant d'appliquer, remplace les placeholders `REGISTRY/annumica-*:TAG`.

### Méthode A — sed (rapide)

```bash
cd deploy/k3s/manifests
REGISTRY=ghcr.io/votre-org
TAG=$(git rev-parse --short HEAD)

for f in 11-backend.yaml 12-backend-migrate.yaml 21-frontend.yaml kustomization.yaml; do
  sed -i \
    -e "s|REGISTRY/annumica-backend:TAG|$REGISTRY/annumica-backend:$TAG|g" \
    -e "s|REGISTRY/annumica-frontend:TAG|$REGISTRY/annumica-frontend:$TAG|g" \
    "$f"
done
```

### Méthode B — Kustomize (recommandé)

```bash
cd deploy/k3s/manifests
kustomize edit set image \
  REGISTRY/annumica-backend=$REGISTRY/annumica-backend:$TAG \
  REGISTRY/annumica-frontend=$REGISTRY/annumica-frontend:$TAG
```

Kustomize patche les références d'images sans modifier les fichiers source — pratique pour CI/CD.

---

## 6. Configurer le backend (secrets + ConfigMap)

Édite [`10-backend-config.yaml`](manifests/10-backend-config.yaml).

### 6.1 ConfigMap `annumica-backend-config`

| Variable | Valeur |
|---|---|
| `OIDC_ISSUER_URL` | URL de ton Keycloak — ex. `https://idp.example.com/realms/annumica` |
| `OIDC_CLIENT_ID` | `annumica-backend` |
| `OIDC_AUDIENCE` | `annumica-backend` (default = clientId) |
| `OIDC_PROVIDER` | `keycloak` (étiquette pour logs) |
| `LOG_LEVEL` | `info` en prod, `debug` en dev |
| `NODE_ENV` | `production` |

### 6.2 Secret `annumica-backend-secrets`

**Ne jamais commiter les vraies valeurs.** Pour un déploiement réel :

```bash
# Générer le secret depuis la CLI (plutôt que de l'écrire dans le YAML)
kubectl -n annumica create secret generic annumica-backend-secrets \
  --from-literal=OIDC_CLIENT_SECRET='<copier depuis KC: client annumica-backend > Credentials>' \
  --from-literal=DATABASE_URL='postgresql://annumica:<mdp>@<host>:5432/annumica' \
  --dry-run=client -o yaml > 10-backend-secret.yaml

# Vérifier puis appliquer
kubectl apply -f 10-backend-secret.yaml
```

> 📌 **Pour la prod**, remplace ce Secret par
> [Sealed Secrets](https://github.com/bitnami-labs/sealed-secrets),
> [External Secrets Operator](https://external-secrets.io/) connecté à
> Vault/AWS SM/GCP SM, ou [SOPS](https://github.com/getsops/sops). Ne
> versionne pas les vrais secrets en clair.

---

## 7. Configurer le frontend (runtime config)

Édite [`20-frontend-config.yaml`](manifests/20-frontend-config.yaml). Cette
ConfigMap contient le fichier `config.js` que le navigateur va charger
avant le bundle React :

```js
window.__ANNUMICA_CONFIG__ = {
  oidcAuthority: 'https://idp.example.com/realms/annumica',
  oidcClientId: 'annumica-frontend',
  oidcRedirectUri: window.location.origin + '/',
  oidcPostLogoutUri: window.location.origin + '/',
  oidcScopes: 'openid profile email groups',
  apiBaseUrl: '/api',         // nginx proxie /api → backend
  claimRoles: 'groups',
};
```

> **Important.** Côté Keycloak, vérifie que `https://annumica.example.com/*`
> (avec le slash et l'asterisk) est bien dans les **Valid redirect URIs**
> et **Web Origins** du client `annumica-frontend`. Le mapping `redirect_uri`
> est strict, sans ça le SPA tombera en `invalid_redirect_uri` après login.

---

## 8. Appliquer la stack

### 8.1 Méthode rapide

```bash
kubectl apply -k deploy/k3s/manifests/
```

### 8.2 Méthode "manuel pas à pas"

Utile pour comprendre l'ordre :

```bash
kubectl apply -f deploy/k3s/manifests/00-namespace.yaml
kubectl apply -f deploy/k3s/manifests/10-backend-config.yaml
kubectl apply -f deploy/k3s/manifests/20-frontend-config.yaml
kubectl apply -f deploy/k3s/manifests/11-backend.yaml
kubectl apply -f deploy/k3s/manifests/21-frontend.yaml
kubectl apply -f deploy/k3s/manifests/30-ingress.yaml
```

### 8.3 État attendu

```bash
kubectl -n annumica get pods,svc,ingress
```

```
NAME                                    READY   STATUS    RESTARTS   AGE
pod/annumica-backend-…                  1/1     Running   0          30s
pod/annumica-backend-…                  1/1     Running   0          30s
pod/annumica-frontend-…                 1/1     Running   0          30s
pod/annumica-frontend-…                 1/1     Running   0          30s

NAME                          TYPE        CLUSTER-IP     PORT(S)
service/annumica-backend      ClusterIP   10.43.…        4001/TCP
service/annumica-frontend     ClusterIP   10.43.…        80/TCP

NAME                       CLASS    HOSTS                  ADDRESS         PORTS
ingress.networking.k8s.io/annumica   traefik  annumica.example.com   <noeud-IP>   80, 443
```

---

## 9. Migrer la base de données

À la **première installation**, applique le schéma Drizzle :

```bash
kubectl apply -f deploy/k3s/manifests/12-backend-migrate.yaml
kubectl -n annumica wait --for=condition=complete --timeout=120s job/annumica-db-migrate
kubectl -n annumica logs job/annumica-db-migrate
```

Tu dois voir Drizzle Kit créer les tables (`categories`, `entries`,
`app_settings`, etc.).

**Pour les déploiements suivants** (release qui ajoute une table) :
```bash
kubectl -n annumica delete job annumica-db-migrate
kubectl apply -f deploy/k3s/manifests/12-backend-migrate.yaml
```

> 📌 **Alternative** : exécuter la migration *à la main* avec
> `kubectl exec -it deploy/annumica-backend -- npx drizzle-kit push`.
> Le Job dédié reste préférable parce qu'il est traçable et idempotent.

---

## 10. Exposer via Ingress + TLS

### 10.1 Domaine + DNS

Configure un enregistrement A pointant `annumica.example.com` vers l'IP du
nœud k3s (ou le LoadBalancer en avant). Vérifie :

```bash
dig +short annumica.example.com
curl -I http://annumica.example.com
```

### 10.2 TLS via cert-manager (Let's Encrypt)

Si tu n'as pas encore cert-manager :

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/latest/download/cert-manager.yaml
```

ClusterIssuer Let's Encrypt :

```yaml
# letsencrypt-issuer.yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata: { name: letsencrypt-prod }
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: ops@example.com
    privateKeySecretRef: { name: letsencrypt-prod }
    solvers:
      - http01:
          ingress: { class: traefik }
```

```bash
kubectl apply -f letsencrypt-issuer.yaml
```

Annote l'Ingress dans [`30-ingress.yaml`](manifests/30-ingress.yaml) :

```yaml
metadata:
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
```

Réapplique. Cert-manager va publier le certificat dans le Secret
`annumica-tls` automatiquement (~30 s).

### 10.3 TLS auto-signé (LAN / dev)

Pour un dev privé sans Let's Encrypt :

```bash
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout tls.key -out tls.crt \
  -subj "/CN=annumica.example.com" \
  -addext "subjectAltName=DNS:annumica.example.com"

kubectl -n annumica create secret tls annumica-tls \
  --cert=tls.crt --key=tls.key
```

Le navigateur va avertir (cert non-signé) — accepter manuellement la 1ère fois.

---

## 11. Vérification post-déploiement

```bash
# 1. Discovery OIDC joignable depuis le cluster ?
kubectl -n annumica run curltest --rm -it --image=curlimages/curl --restart=Never -- \
  curl -s ${OIDC_ISSUER_URL}/.well-known/openid-configuration | head -200

# 2. Backend en bonne santé ?
kubectl -n annumica port-forward svc/annumica-backend 4001:4001 &
curl -s http://localhost:4001/api/health
# {"status":"ok","timestamp":"…"}

# 3. Frontend up ?
kubectl -n annumica port-forward svc/annumica-frontend 8080:80 &
curl -s http://localhost:8080/ | head -3
# <!DOCTYPE html> <html …>

# 4. config.js bien servi avec les bonnes valeurs ?
curl -s http://localhost:8080/config.js
```

Puis ouvre **https://annumica.example.com** dans un navigateur :
1. Redirect vers Keycloak avec `code_challenge=…&state=…&scope=openid profile email groups`.
2. Login utilisateur dev (`admin/admin` si tu réutilises le realm).
3. Retour sur l'app avec sidebar visible.
4. `/admin/users` se charge avec la liste KC.

---

## 12. Mises à jour et rollback

### 12.1 Rebuild + redéploiement

```bash
NEW_TAG=$(git rev-parse --short HEAD)
docker build -f deploy/k3s/Dockerfile.backend  -t $REGISTRY/annumica-backend:$NEW_TAG  .
docker build -f deploy/k3s/Dockerfile.frontend -t $REGISTRY/annumica-frontend:$NEW_TAG .
docker push $REGISTRY/annumica-backend:$NEW_TAG
docker push $REGISTRY/annumica-frontend:$NEW_TAG

cd deploy/k3s/manifests
kustomize edit set image \
  REGISTRY/annumica-backend=$REGISTRY/annumica-backend:$NEW_TAG \
  REGISTRY/annumica-frontend=$REGISTRY/annumica-frontend:$NEW_TAG
kubectl apply -k .
```

Le `RollingUpdate` (maxSurge:1, maxUnavailable:0) garantit zero-downtime
quand la nouvelle release est `Ready`.

### 12.2 Forcer un restart sans changer d'image

Utile après modif de ConfigMap ou Secret (les pods ne se recyclent pas
automatiquement) :

```bash
kubectl -n annumica rollout restart deploy/annumica-backend
kubectl -n annumica rollout restart deploy/annumica-frontend
```

### 12.3 Rollback

```bash
kubectl -n annumica rollout history deploy/annumica-backend
kubectl -n annumica rollout undo    deploy/annumica-backend
# ou cibler une révision précise :
kubectl -n annumica rollout undo    deploy/annumica-backend --to-revision=3
```

### 12.4 Changer d'IdP sans rebuild

1. Éditer la ConfigMap `annumica-frontend-config` (key `config.js`) avec la nouvelle authority.
2. Éditer la ConfigMap `annumica-backend-config` (`OIDC_ISSUER_URL`, …).
3. Éventuellement updater le Secret `annumica-backend-secrets` (nouveau `OIDC_CLIENT_SECRET`).
4. `kubectl rollout restart` des deux Deployments.

Aucun rebuild d'image n'est requis — c'est le contrat de portabilité OIDC
décrit dans [`docs/AUTH.md`](../../docs/AUTH.md).

---

## 13. Diagnostic

| Symptôme | Cause probable | Investigation |
|---|---|---|
| Pod backend `CrashLoopBackOff` immédiatement | Variable obligatoire (`OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`) manquante ou DB injoignable | `kubectl -n annumica logs <pod> --previous` |
| Pod backend démarre puis crash après 30s | Discovery OIDC échoue (issuer injoignable depuis le cluster) | Lance le `curltest` du §11.1 |
| Pod backend en `Ready: false` ralenti | Readiness probe sur `/api/health` qui timeout | DB lente ? `kubectl exec -it … -- node -e "..."` pour test |
| 502 Bad Gateway au navigateur | Backend down ou Service mal configuré | `kubectl -n annumica get endpoints` — doit contenir des IPs |
| 401 `Invalid token` côté backend | Le SPA renvoie un token sans le bon `aud` ou signé par un autre issuer | Décoder le token dans Network → POST /token. Vérifier le mapper Audience dans Keycloak (cf. [`auth/keycloak/README.md`](../../auth/keycloak/README.md)) |
| 403 `unknown_error` sur `/api/users` | Service account KC sans les rôles `realm-management` | Re-vérifier l'utilisateur `service-account-annumica-backend` dans le realm |
| `redirect_uri did not match any registered redirect_uris` | Ton hostname public n'est pas dans `redirectUris` du client KC | Ajouter `https://annumica.example.com/*` côté Keycloak |
| Login boucle avec `?error=invalid_scope` | Les scopes demandés n'existent pas dans le realm | Vérifier que `profile`, `email`, `groups` sont dans `scopes_supported` (re-import du realm-export si besoin) |
| Frontend affiche `Annumica runtime configuration error` | La ConfigMap `config.js` n'est pas montée correctement | `kubectl -n annumica exec deploy/annumica-frontend -- cat /usr/share/nginx/html/config.js` |
| Migration Job en `Error` | DB inaccessible ou utilisateur sans droits DDL | `kubectl -n annumica logs job/annumica-db-migrate` |

### Logs en streaming

```bash
# Backend
kubectl -n annumica logs -f deploy/annumica-backend

# Frontend (peu loquace : juste les access logs nginx)
kubectl -n annumica logs -f deploy/annumica-frontend
```

### Shell dans un pod

```bash
kubectl -n annumica exec -it deploy/annumica-backend -- sh
# tester la connectivité IdP
wget -qO- $OIDC_ISSUER_URL/.well-known/openid-configuration | head
```

### Re-récupérer un secret existant

```bash
kubectl -n annumica get secret annumica-backend-secrets -o jsonpath='{.data.OIDC_CLIENT_SECRET}' | base64 -d
```

---

## Annexe — Tableau récap des fichiers

| Chemin | Rôle |
|---|---|
| `deploy/k3s/Dockerfile.backend` | Image prod backend (multi-stage, Node 20 alpine) |
| `deploy/k3s/Dockerfile.frontend` | Image prod frontend (multi-stage, nginx alpine) |
| `deploy/k3s/nginx.conf.template` | Gabarit nginx (SPA fallback + proxy `${ANNUMICA_BASE_PATH}api/*`), substitue au demarrage |
| `deploy/k3s/docker-entrypoint.d/15-annumica-base-path.envsh` | Normalise `ANNUMICA_BASE_PATH` avant l'envsubst |
| `deploy/k3s/manifests/00-namespace.yaml` | Namespace `annumica` |
| `deploy/k3s/manifests/10-backend-config.yaml` | ConfigMap + Secret backend |
| `deploy/k3s/manifests/11-backend.yaml` | Deployment + Service backend |
| `deploy/k3s/manifests/12-backend-migrate.yaml` | Job migration DB |
| `deploy/k3s/manifests/20-frontend-config.yaml` | ConfigMap `config.js` |
| `deploy/k3s/manifests/21-frontend.yaml` | Deployment + Service frontend |
| `deploy/k3s/manifests/30-ingress.yaml` | Ingress Traefik avec TLS |
| `deploy/k3s/manifests/kustomization.yaml` | Pour `kubectl apply -k .` |

Pour aller plus loin :
- [`deploy/k3s/argocd/README.md`](argocd/README.md) : **GitOps avec ArgoCD + auto-update d'images depuis Zot/OCI**
- [`docs/AUTH.md`](../../docs/AUTH.md) : contrat OIDC, flow PKCE, 8 tests de validation
- [`auth/keycloak/README.md`](../../auth/keycloak/README.md) : import / export du realm Keycloak
- [`MIGRATION_PLAN.md`](../../MIGRATION_PLAN.md) : historique du refactoring portable OIDC
