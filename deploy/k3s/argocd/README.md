# Déploiement Annumica avec ArgoCD + Zot

Ce guide complète [`deploy/k3s/README.md`](../README.md) en remplaçant les
`kubectl apply -k` manuels par un workflow **GitOps via ArgoCD**, avec
**auto-update des images** poussées dans un registre **Zot** (ou tout
autre registre OCI compatible).

> **À qui c'est destiné.** Tu as déjà un cluster k3s, tu construis des
> images Annumica dans une CI (GitLab CI / Github Actions / Jenkins) qui
> les pousse dans Zot, et tu veux que le cluster se mette à jour
> **automatiquement** dès qu'une nouvelle version est disponible.

```
┌──────────┐  push tag X.Y.Z   ┌──────────┐
│ CI (GH/  │ ────────────────▶ │  Zot     │ ◀──── ArgoCD Image
│ GitLab)  │                   │  OCI     │       Updater (poll /v2/.../tags/list)
└──────────┘                   └──────────┘             │
                                                        │ détecte X.Y.(Z+1)
                                                        ▼
                                  ┌─────────────────────┐
                                  │ Repo Git (manifests)│
                                  │ ─ commit auto       │
                                  │   "Image update     │
                                  │    backend→X.Y.Z+1" │
                                  └─────────┬───────────┘
                                            │ webhook / poll
                                            ▼
                                  ┌─────────────────────┐
                                  │ ArgoCD              │ ─ sync auto
                                  │ Application         │   selfHeal=true
                                  │ annumica            │
                                  └─────────┬───────────┘
                                            │ kubectl apply -k
                                            ▼
                                       k3s cluster
                                       (annumica ns)
```

## Sommaire

1. [Pré-requis](#1-pré-requis)
2. [Installer ArgoCD sur k3s](#2-installer-argocd-sur-k3s)
3. [Installer ArgoCD Image Updater](#3-installer-argocd-image-updater)
4. [Préparer le repo Git](#4-préparer-le-repo-git)
5. [Déclarer l'Application ArgoCD](#5-déclarer-lapplication-argocd)
6. [Configurer Zot pour Image Updater](#6-configurer-zot-pour-image-updater)
7. [Stratégies de mise à jour](#7-stratégies-de-mise-à-jour)
8. [Workflow CI : pousser une nouvelle version](#8-workflow-ci--pousser-une-nouvelle-version)
9. [Bootstrap depuis zéro](#9-bootstrap-depuis-zéro)
10. [Diagnostic](#10-diagnostic)

---

## 1. Pré-requis

- Cluster k3s fonctionnel + `kubectl` configuré.
- Repo Git accessible (HTTPS ou SSH) contenant ce dossier `deploy/k3s/`.
- Registre Zot accessible **depuis le cluster** ET **depuis ArgoCD Image Updater**.
- (Optionnel) Webhook depuis Zot vers ArgoCD pour réactivité, sinon polling 2 min.

> **Pourquoi Zot ?** ArgoCD Image Updater consomme l'API OCI Distribution Spec
> standard (`/v2/<repo>/tags/list`). Zot l'implémente nativement —
> même chose qu'avec Harbor, ECR, GHCR, ACR, GAR. Le tuto fonctionne tel quel
> pour ces alternatives en changeant juste l'URL et le nom de section.

---

## 2. Installer ArgoCD sur k3s

```bash
kubectl create namespace argocd
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

# Attendre que tout démarre (~2 min)
kubectl -n argocd wait --for=condition=ready pod --all --timeout=300s
```

### 2.1 Récupérer le mot de passe admin initial

```bash
kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d ; echo
```

### 2.2 Accéder à l'UI

Soit en port-forward :
```bash
kubectl -n argocd port-forward svc/argocd-server 8081:443
# Ouvrir https://localhost:8081 (cert auto-signé)
```

Soit via Ingress dédié (Traefik) :
```yaml
# argocd-ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: argocd
  namespace: argocd
  annotations:
    traefik.ingress.kubernetes.io/router.entrypoints: websecure
    traefik.ingress.kubernetes.io/router.tls: "true"
    traefik.ingress.kubernetes.io/service.serversscheme: https
spec:
  ingressClassName: traefik
  tls:
    - hosts: [argocd.example.com]
      secretName: argocd-tls
  rules:
    - host: argocd.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service: { name: argocd-server, port: { number: 443 } }
```

### 2.3 CLI argocd (optionnel mais pratique)

```bash
curl -fsSL https://github.com/argoproj/argo-cd/releases/latest/download/argocd-linux-amd64 \
  -o /usr/local/bin/argocd && chmod +x /usr/local/bin/argocd

argocd login argocd.example.com --username admin --password '<from §2.1>'
```

---

## 3. Installer ArgoCD Image Updater

```bash
kubectl apply -n argocd -f \
  https://raw.githubusercontent.com/argoproj-labs/argocd-image-updater/stable/manifests/install.yaml

kubectl -n argocd wait --for=condition=ready pod \
  -l app.kubernetes.io/name=argocd-image-updater --timeout=120s

# Vérifier les logs
kubectl -n argocd logs deploy/argocd-image-updater --tail=20
```

Tu dois voir `Starting argocd-image-updater` sans erreur.

---

## 4. Préparer le repo Git

Le repo doit contenir au moins :

```
deploy/k3s/
├── manifests/
│   ├── kustomization.yaml      ← cible que Image Updater patchera
│   ├── 00-namespace.yaml
│   ├── 10-backend-config.yaml
│   ├── 11-backend.yaml
│   ├── ...
│   └── 30-ingress.yaml
└── argocd/
    ├── application.yaml
    └── image-updater-config.yaml
```

### 4.1 Mettre à jour `manifests/kustomization.yaml`

Image Updater (mode `write-back-target: kustomization`) édite ce fichier
en place. Remplace les placeholders par les vrais noms d'image **avant
le premier commit** :

```yaml
images:
  - name: REGISTRY/annumica-backend
    newName: zot.example.com/annumica/backend
    newTag: 0.1.0
  - name: REGISTRY/annumica-frontend
    newName: zot.example.com/annumica/frontend
    newTag: 0.1.0
```

> Le `newTag` initial sera remplacé automatiquement par Image Updater dès
> qu'une nouvelle version arrive. Choisis une version qui existe déjà
> dans Zot (sinon le premier sync échouera).

### 4.2 Donner accès au repo à ArgoCD

Si ton repo est privé, déclare les credentials sous forme de Secret dans
le namespace `argocd` (label `argocd.argoproj.io/secret-type: repository`) —
exemple complet dans [`image-updater-config.yaml`](image-updater-config.yaml).

Repo public ? Rien à faire, ArgoCD le clone en anonyme.

---

## 5. Déclarer l'Application ArgoCD

Le fichier [`application.yaml`](application.yaml) contient une Application
prête à l'emploi. Adapte trois choses :

| Champ | Valeur |
|---|---|
| `spec.source.repoURL` | URL de ton repo Git |
| `spec.source.targetRevision` | branche (`main`, `prod`, …) |
| `image-list` (annotation) | `backend=zot.example.com/annumica/backend, frontend=zot.example.com/annumica/frontend` |

Applique :

```bash
kubectl apply -f deploy/k3s/argocd/application.yaml
```

Dans l'UI ArgoCD tu vois la nouvelle Application `annumica`. Au bout
d'une trentaine de secondes elle passe en `Synced ✓ Healthy 💚`.

---

## 6. Configurer Zot pour Image Updater

### 6.1 ConfigMap `argocd-image-updater-config`

Le fichier [`image-updater-config.yaml`](image-updater-config.yaml) déclare
le registre Zot dans la conf d'Image Updater. Adapte :

- `api_url` et `prefix` : URL publique de ton Zot
- `credentials` : référence un Secret (cf. §6.2)
- `insecure: yes` si Zot est en HTTP plat (lab)

```bash
kubectl apply -f deploy/k3s/argocd/image-updater-config.yaml

# Forcer un reload d'Image Updater
kubectl -n argocd rollout restart deploy/argocd-image-updater
```

### 6.2 Secrets

Trois secrets sont nécessaires (tous dans `image-updater-config.yaml`) :

| Secret | Namespace | Rôle |
|---|---|---|
| `zot-creds` | `argocd` | Auth Image Updater pour `GET /v2/.../tags/list` |
| `zot-pull` | `annumica` | Auth des nœuds Kubernetes pour `docker pull` les images |
| `git-creds` | `argocd` | Auth pour le push commit GitOps (write-back) |

Pour les générer en CLI (plus sûr que de mettre les vraies valeurs dans
le YAML versionné) :

```bash
# Auth Zot — un seul secret, copié dans les deux namespaces
kubectl -n argocd create secret docker-registry zot-creds \
  --docker-server=zot.example.com \
  --docker-username='<user>' \
  --docker-password='<token>' \
  --docker-email='ops@example.com'

kubectl -n annumica create secret docker-registry zot-pull \
  --docker-server=zot.example.com \
  --docker-username='<user>' \
  --docker-password='<token>'

# Auth Git pour le write-back
kubectl -n argocd create secret generic git-creds \
  --from-literal=type=git \
  --from-literal=url=https://git.example.com/votre-org/annumica.git \
  --from-literal=username=argocd-bot \
  --from-literal=password=<PAT-write-on-main>
kubectl -n argocd label secret git-creds argocd.argoproj.io/secret-type=repository
```

### 6.3 Faire référencer `imagePullSecrets` dans les Deployments

Pour que les nœuds k3s puissent tirer les images de Zot, les Deployments
backend et frontend doivent référencer le Secret `zot-pull`. Ajoute en
fin de leur `spec.template.spec` :

```yaml
spec:
  template:
    spec:
      imagePullSecrets:
        - name: zot-pull
```

Soit en éditant `11-backend.yaml` / `21-frontend.yaml`, soit via un patch
Kustomize. Voir [§9](#9-bootstrap-depuis-zéro) pour un patch propre.

---

## 7. Stratégies de mise à jour

Image Updater supporte 4 stratégies. Choix par image via l'annotation
`<alias>.update-strategy` :

| Stratégie | Trigger | Pour qui |
|---|---|---|
| `semver` | Nouveau tag matchant `vX.Y.Z` (ou `X.Y.Z`) supérieur | **Recommandé en prod**. Versions explicites, traçabilité Git. |
| `newest-build` | Tag avec le `created` OCI le plus récent | Dev / preview env. Le tag peut être un hash de commit. |
| `alphabetical` | Tag le plus haut en ordre lexico | Compat avec des conventions `2026.05.27.1` |
| `digest` | Le tag (ex. `latest`) re-pointé sur un autre digest | Anti-pattern en prod, OK pour staging |

Notre [`application.yaml`](application.yaml) est en `semver` par défaut avec
un `allow-tags: regexp:^\d+\.\d+\.\d+$` qui **exclut explicitement** les
tags non-semver (commits, branches, rc-*, …).

### Variantes utiles

```yaml
# Suivre uniquement les patches d'une mineure (ne jamais bumper en 0.2.x)
argocd-image-updater.argoproj.io/backend.update-strategy: semver
argocd-image-updater.argoproj.io/backend.allow-tags: regexp:^0\.1\.\d+$

# Inclure les pre-releases en staging
argocd-image-updater.argoproj.io/backend.allow-tags: regexp:^\d+\.\d+\.\d+(-rc\.\d+)?$

# Suivre uniquement le tag mobile `latest` (digest-based)
argocd-image-updater.argoproj.io/backend.update-strategy: digest
argocd-image-updater.argoproj.io/backend.allow-tags: regexp:^latest$
```

---

## 8. Workflow CI : pousser une nouvelle version

Le workflow [Gitea Actions](https://docs.gitea.com/usage/actions/) tout-fait
est versionné dans [`.gitea/workflows/build-and-push.yml`](../../../.gitea/workflows/build-and-push.yml).
Il s'exécute automatiquement sur tout tag Git de la forme `X.Y.Z` et pousse
deux images sur Zot : `X.Y.Z` (immuable) + `latest` (mobile).

### 8.1 Pré-requis Gitea (une seule fois)

| Étape | Action |
|---|---|
| Activer les Actions sur le repo | *Settings → Actions → Enable Actions* |
| Enregistrer un runner | Suivre [https://docs.gitea.com/usage/actions/act-runner](https://docs.gitea.com/usage/actions/act-runner). Le runner doit avoir le label `ubuntu-latest`. Le plus simple : `docker run --rm -it gitea/act_runner:latest register` puis `daemon` |
| Définir les secrets du repo | *Settings → Actions → Secrets → Add* : `ZOT_USER`, `ZOT_TOKEN` |

> Si tu héberges Gitea Actions sur le même serveur que Zot (LAN privé), le
> runner peut tourner en container Docker sur le même hôte. Pour Buildx +
> docker-in-docker, le runner act_runner doit avoir accès au socket
> Docker : `-v /var/run/docker.sock:/var/run/docker.sock`.

### 8.2 Workflow par défaut

Extrait — voir le fichier complet [.gitea/workflows/build-and-push.yml](../../../.gitea/workflows/build-and-push.yml) :

```yaml
name: Build & push to Zot
on:
  push:
    tags: ['[0-9]+.[0-9]+.[0-9]+']
env:
  ZOT_HOST: zot.example.com
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          registry: ${{ env.ZOT_HOST }}
          username: ${{ secrets.ZOT_USER }}
          password: ${{ secrets.ZOT_TOKEN }}
      - uses: docker/setup-buildx-action@v3
      - uses: docker/build-push-action@v5
        with:
          context: .
          file: deploy/k3s/Dockerfile.backend
          push: true
          tags: ${{ env.ZOT_HOST }}/annumica/backend:${{ github.ref_name }}
      - uses: docker/build-push-action@v5
        with:
          context: .
          file: deploy/k3s/Dockerfile.frontend
          push: true
          tags: ${{ env.ZOT_HOST }}/annumica/frontend:${{ github.ref_name }}
```

> Le contexte `${{ github.* }}` est conservé tel quel sur Gitea pour
> compatibilité avec les actions du Marketplace GitHub — ne pas le renommer.

### 8.3 Auth Gitea pour ArgoCD (write-back)

Le Secret `git-creds` du §6.2 doit pointer sur ton instance Gitea. Génère
un **Token d'accès personnel** sous un compte tech (par ex. `argocd-bot`) :

```
Gitea UI → ton avatar → Settings → Applications → Generate New Token
  Nom        : argocd-image-updater
  Scopes     : ☑ write:repository    (suffisant pour push commits)
```

Puis :

```bash
kubectl -n argocd create secret generic git-creds \
  --from-literal=type=git \
  --from-literal=url=https://gitea.example.com/votre-org/annumica.git \
  --from-literal=username=argocd-bot \
  --from-literal=password='<TOKEN_GITEA_ICI>'
kubectl -n argocd label secret git-creds argocd.argoproj.io/secret-type=repository
```

L'utilisateur `argocd-bot` doit avoir les droits **Write** sur le repo
(*Repo Settings → Collaborators*) ou être membre d'une équipe avec ce droit.

### 8.4 Workflow opérateur (après les étapes 8.1–8.3)

```bash
# Sur ton poste, après avoir fini une feature
git tag 0.1.4
git push origin 0.1.4
```

→ Gitea Actions build et push `0.1.4` sur Zot.
→ Image Updater détecte (poll 2 min ou webhook).
→ Commit auto sur Git : `chore(image-update): Updates backend to 0.1.4`.
→ ArgoCD voit le commit (poll 3 min ou webhook), sync.
→ k3s applique la `kustomization` mise à jour, RollingUpdate, ~30 s.

Latence totale typique : **3 à 5 min sans webhook, 10 s avec webhook**.

### 8.5 Webhook Gitea → ArgoCD (optionnel, réactivité maximale)

Pour éviter le polling 3 min côté ArgoCD :

```
Repo Gitea → Settings → Webhooks → Add Webhook → Gitea
  Target URL    : https://argocd.example.com/api/webhook
  HTTP Method   : POST
  POST Content  : application/json
  Trigger On    : ☑ Push events
  Secret        : <même valeur que la conf argocd-secret/webhook.gitea.secret>
```

Côté ArgoCD, déclare le secret webhook dans `argocd-secret` (ns `argocd`) :

```bash
kubectl -n argocd patch secret argocd-secret \
  --type=merge -p '{"stringData":{"webhook.gitea.secret":"<MEME_SECRET>"}}'
```

Avec ça, chaque push (y compris celui d'Image Updater) déclenche une
re-sync immédiate de l'Application. Latence ramenée à quelques secondes.

### 8.6 Webhook Zot → Image Updater (optionnel, encore plus réactif)

Image Updater n'expose pas de webhook direct. La solution :
- Configurer un webhook Zot vers ArgoCD `/api/webhook` à chaque push d'image.
- ArgoCD invalide alors son cache et re-évalue l'Application — mais ne
  trigger pas Image Updater pour autant.
- Pour réagir < 10 s, il faut soit baisser `interval` dans
  l'Image Updater Deployment (par défaut 2 min), soit utiliser le sidecar
  Argo Events / Webhook Adapter (avancé).

En pratique, un cycle de 2 min est largement suffisant pour 99% des cas.

---

## 9. Bootstrap depuis zéro

Vue d'ensemble pour partir d'un cluster vierge jusqu'au flow GitOps complet.

```bash
# 0. Cluster k3s up
kubectl get nodes

# 1. Installer ArgoCD + Image Updater
kubectl create namespace argocd
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj-labs/argocd-image-updater/stable/manifests/install.yaml
kubectl -n argocd wait --for=condition=ready pod --all --timeout=300s

# 2. Préparer le namespace annumica + ses secrets
kubectl create namespace annumica
kubectl -n annumica create secret docker-registry zot-pull \
  --docker-server=zot.example.com \
  --docker-username='<user>' --docker-password='<token>'
kubectl -n annumica create secret generic annumica-backend-secrets \
  --from-literal=OIDC_CLIENT_SECRET='<KC secret>' \
  --from-literal=DATABASE_URL='postgresql://...'

# 3. Secrets ArgoCD/Image Updater (cf. §6.2)
kubectl -n argocd create secret docker-registry zot-creds \
  --docker-server=zot.example.com \
  --docker-username='<user>' --docker-password='<token>'
kubectl -n argocd create secret generic git-creds \
  --from-literal=type=git \
  --from-literal=url=https://git.example.com/votre-org/annumica.git \
  --from-literal=username=argocd-bot \
  --from-literal=password='<PAT>'
kubectl -n argocd label secret git-creds argocd.argoproj.io/secret-type=repository

# 4. ConfigMap Image Updater (Zot)
kubectl apply -f deploy/k3s/argocd/image-updater-config.yaml
kubectl -n argocd rollout restart deploy/argocd-image-updater

# 5. Patcher kustomization.yaml avec les vrais noms d'image (1ère fois)
cd deploy/k3s/manifests
kustomize edit set image \
  REGISTRY/annumica-backend=zot.example.com/annumica/backend:0.1.0 \
  REGISTRY/annumica-frontend=zot.example.com/annumica/frontend:0.1.0
git commit -am "deploy: bootstrap with 0.1.0 images"
git push

# 6. Créer l'Application ArgoCD
kubectl apply -f deploy/k3s/argocd/application.yaml

# 7. Tag une release dans Git — Image Updater prend le relais
git tag 0.1.0 && git push origin 0.1.0
```

### Patch Kustomize pour `imagePullSecrets`

Si tu ne veux pas modifier `11-backend.yaml` / `21-frontend.yaml`, ajoute
ce patch dans `manifests/kustomization.yaml` :

```yaml
patches:
  - target: { kind: Deployment, name: annumica-backend }
    patch: |
      - op: add
        path: /spec/template/spec/imagePullSecrets
        value: [{ name: zot-pull }]
  - target: { kind: Deployment, name: annumica-frontend }
    patch: |
      - op: add
        path: /spec/template/spec/imagePullSecrets
        value: [{ name: zot-pull }]
```

---

## 10. Diagnostic

### 10.1 L'Application reste `OutOfSync` indéfiniment

```bash
kubectl -n argocd get app annumica -o yaml | grep -A10 status
argocd app sync annumica         # force un sync
```

Vérifie aussi que les credentials Git fonctionnent :
```bash
kubectl -n argocd logs deploy/argocd-repo-server --tail=50 | grep -i error
```

### 10.2 Image Updater ne détecte pas la nouvelle version

```bash
# Voir ce qu'Image Updater fait
kubectl -n argocd logs deploy/argocd-image-updater --tail=100

# Forcer une évaluation immédiate (au lieu d'attendre 2 min)
kubectl -n argocd exec deploy/argocd-image-updater -- \
  /usr/local/bin/argocd-image-updater test annumica
```

Causes fréquentes :
- Le tag de la nouvelle image ne matche pas `allow-tags` (regexp).
- `pull-secret` n'est pas valide (Zot rejette le `GET /v2/.../tags/list` en 401).
- Le tag existe dans Zot mais sa version semver est **inférieure** à celle de `kustomization.yaml`.

### 10.3 Image Updater détecte mais ne commit pas

```bash
kubectl -n argocd logs deploy/argocd-image-updater | grep -i "git\|commit\|push"
```

Causes fréquentes :
- `git-creds` invalide ou pas labellé `argocd.argoproj.io/secret-type=repository`.
- Le PAT n'a pas les droits `write` sur la branche.
- `write-back-target: kustomization` mais `kustomization.yaml` ne contient
  pas la section `images:` que tu veux patcher.

### 10.4 ArgoCD sync mais les pods en `ImagePullBackOff`

```bash
kubectl -n annumica describe pod -l app.kubernetes.io/name=annumica-backend | grep -i "Failed\|secret"
```

`imagePullSecrets` manque dans le Deployment, OU le Secret `zot-pull` est
mauvais. Revérifie §6.2 et §6.3.

### 10.5 Cycle infini de commits par Image Updater

Symptôme : Image Updater commit en boucle même sans nouvelle image.

Cause : le `kustomization.yaml` est mis à jour mais Image Updater
relit l'**état d'origine** (cache stale) → recommit. Solution :
`kubectl -n argocd rollout restart deploy/argocd-image-updater`.

---

## Annexe — Fichiers fournis

| Fichier | Rôle |
|---|---|
| [`application.yaml`](application.yaml) | Application ArgoCD pointant sur `deploy/k3s/manifests/`, avec annotations Image Updater |
| [`image-updater-config.yaml`](image-updater-config.yaml) | ConfigMap registres + Secrets (Zot creds, pull, Git creds) à adapter |
| [`README.md`](README.md) | Ce tuto |

Pour la stack k3s nue (sans GitOps), voir [`deploy/k3s/README.md`](../README.md).
Pour le contrat OIDC, voir [`docs/AUTH.md`](../../../docs/AUTH.md).
