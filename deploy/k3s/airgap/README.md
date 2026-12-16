# Déploiement Annumica en air-gap (USB → Zot → ArgoCD)

Ce guide couvre le scénario **sans CI/CD ni Internet côté cluster** :

- Les images sont construites manuellement sur un poste de dev avec accès Internet (réseau A).
- Elles sont transférées **physiquement par clé USB** vers le réseau cible (réseau B, air-gap).
- Le registre **Zot** sur le réseau B reçoit les images.
- **ArgoCD Image Updater** détecte les nouveaux tags sur Zot et redéploie sans qu'aucune commande humaine ne touche Gitea/Kubernetes.

```
┌──────────────────────────────┐        ┌──────────────────────────────────┐
│ Réseau A — avec Internet     │        │ Réseau B — air-gap (offline)     │
│                              │        │                                  │
│  ┌────────────────┐          │        │   ┌──────────┐                   │
│  │ Poste de dev   │          │        │   │  Zot     │ ◀────┐            │
│  │  docker build  │  USB     │        │   │ registry │      │ push       │
│  │  skopeo copy   │ ───────────────────────│          │      │ skopeo     │
│  │  oci-archive:  │  *.tar   │        │   └────┬─────┘      │            │
│  └────────────────┘          │        │        │ tags/list  │            │
│                              │        │        ▼            │            │
└──────────────────────────────┘        │   ┌──────────┐  ┌───┴──────┐     │
                                        │   │ ArgoCD   │  │ Poste    │     │
                                        │   │ + Image  │  │ ops Linux│     │
                                        │   │ Updater  │  │ skopeo   │     │
                                        │   └────┬─────┘  └──────────┘     │
                                        │        │ commit GitOps           │
                                        │        ▼                         │
                                        │   ┌──────────┐                   │
                                        │   │ Gitea    │ ──► ArgoCD sync   │
                                        │   │ manifests│      ──► k3s      │
                                        │   └──────────┘                   │
                                        └──────────────────────────────────┘
```

## Sommaire

1. [Hypothèses](#1-hypothèses)
2. [Outillage requis](#2-outillage-requis)
3. [Étape 1 — Build et export (réseau A, online)](#3-étape-1--build-et-export-réseau-a-online)
4. [Étape 2 — Transfert USB](#4-étape-2--transfert-usb)
5. [Étape 3 — Import dans Zot (réseau B, air-gap)](#5-étape-3--import-dans-zot-réseau-b-air-gap)
6. [Étape 4 — Vérification et déploiement automatique](#6-étape-4--vérification-et-déploiement-automatique)
7. [Première installation — comment amorcer sans aucune image dans Zot ?](#7-première-installation--comment-amorcer-sans-aucune-image-dans-zot-)
8. [Rollback et gestion des versions](#8-rollback-et-gestion-des-versions)
9. [Diagnostic](#9-diagnostic)

---

## 1. Hypothèses

- **Réseau A** (avec Internet) : ta machine de dev (Windows/Mac/Linux), peut faire `docker pull` depuis Internet, n'a aucun accès au réseau B.
- **Réseau B** (air-gap) : héberge Zot, Gitea (avec ton dépôt Annumica + manifestes), un cluster k3s, ArgoCD + Image Updater déjà installés. **Pas d'Internet**.
- **Le passage A→B** : une clé USB physique transportée à la main.
- **Gitea et le cluster k3s sont sur le même réseau B**. Image Updater push ses commits dans Gitea local.

Ce que ce guide **n'a pas besoin** :
- Aucune CI sur le réseau A.
- Aucune CI sur le réseau B.
- Pas d'Internet sur le réseau B (Zot, Gitea, ArgoCD : tous LAN).

---

## 2. Outillage requis

### Réseau A — poste de dev

| Outil | Pourquoi | Install |
|---|---|---|
| `docker` | Build des images | Docker Desktop / docker-engine |
| `skopeo` (recommandé) | Export OCI compact + vérif digest | apt/dnf/brew install skopeo. Sur Windows, **via WSL2** (`wsl --install` → `sudo apt install skopeo`) |
| `sha256sum` | Hash d'intégrité | Linux/WSL natif, macOS via `brew install coreutils` |

> Variante "Docker only" : si tu ne veux pas installer skopeo sur le poste online, utilise [build-and-export.ps1](scripts/build-and-export.ps1) (PowerShell) qui se base sur `docker save`. Inconvénient : ~30% plus volumineux que l'OCI archive.

### Réseau B — poste opérateur (celui qui branche la clé USB)

| Outil | Pourquoi | Install |
|---|---|---|
| `skopeo` | Push direct OCI archive → Zot, conserve digest | apt/dnf install skopeo |
| `jq` | Lire MANIFEST.json | apt/dnf install jq |
| `curl` | Vérif tags Zot | natif |

Pas besoin de Docker sur ce poste : skopeo copie un fichier `.tar` vers un endpoint HTTP. Plus léger.

### Réseau B — cluster k3s (déjà préparé)

- ArgoCD + Image Updater installés et configurés (cf. [`deploy/k3s/argocd/README.md`](../argocd/README.md)).
- `imagePullSecrets` Zot présent dans le namespace `annumica`.
- L'Application ArgoCD pointe sur le repo Gitea local.

---

## 3. Étape 1 — Build et export (réseau A, online)

Le script [scripts/build-and-export.sh](scripts/build-and-export.sh) fait
tout en une commande : build des deux images, export OCI compact,
checksums, manifest.json, README pour l'opérateur.

```bash
# Depuis la RACINE du dépôt
chmod +x deploy/k3s/airgap/scripts/build-and-export.sh

./deploy/k3s/airgap/scripts/build-and-export.sh \
    0.2.0 \
    zot.airgap.lan \
    ./airgap-bundle
```

→ produit l'arborescence :

```
airgap-bundle/0.2.0/
├── backend.oci.tar         # archive OCI compacte (~80 MB)
├── frontend.oci.tar        # ~25 MB
├── MANIFEST.json           # version, registre cible, digests, tailles
├── checksums.sha256        # SHA-256 des deux .tar
└── README.txt              # instructions pour l'opérateur côté air-gap
```

### 3.1 Variante "Docker only" (Windows sans WSL)

```powershell
.\deploy\k3s\airgap\scripts\build-and-export.ps1 `
  -Version 0.2.0 `
  -Registry zot.airgap.lan `
  -OutDir   .\airgap-bundle
```

Identique fonctionnellement, sortie en `backend.docker.tar` / `frontend.docker.tar` (~30% plus gros).

### 3.2 À vérifier avant transfert

```bash
ls -lh airgap-bundle/0.2.0/
cat    airgap-bundle/0.2.0/MANIFEST.json
sha256sum -c airgap-bundle/0.2.0/checksums.sha256   # doit afficher OK
```

---

## 4. Étape 2 — Transfert USB

### 4.1 Préparer la clé

Formatage suggéré : **exFAT** (lisible Linux + macOS + Windows, supporte les gros fichiers).

```bash
# Linux/macOS
cp -r airgap-bundle/0.2.0 /run/media/$USER/USB_KEY/annumica/
```

```powershell
# Windows
Copy-Item -Recurse .\airgap-bundle\0.2.0 E:\annumica\
```

Pour les très gros bundles (>4 GB), envisager **ext4** + un Linux des deux côtés.

### 4.2 Hygiène

- Démonter / éjecter proprement avant de débrancher : `umount /run/media/$USER/USB_KEY` ou `Dismount-Volume`.
- À l'arrivée, refaire `sha256sum -c checksums.sha256` pour détecter une éventuelle corruption pendant le transport.

### 4.3 Politique sécurité (optionnel)

Si tu dois prouver la chaîne de confiance :

```bash
# Réseau A — signer le manifest
cd airgap-bundle/0.2.0
gpg --armor --detach-sign --output MANIFEST.json.sig MANIFEST.json
```

```bash
# Réseau B — vérifier
gpg --verify MANIFEST.json.sig MANIFEST.json
```

---

## 5. Étape 3 — Import dans Zot (réseau B, air-gap)

Le script [scripts/import-to-zot.sh](scripts/import-to-zot.sh) lit le
`MANIFEST.json` et pousse chaque archive vers Zot avec son `target_tag`.

```bash
# Brancher la clé, monter si nécessaire
sudo mount /dev/sdb1 /mnt/usb

# Credentials Zot (jamais en clair dans un script versionné)
export ZOT_USER='annumica-ci'
export ZOT_TOKEN='<password ou token>'

# Push
chmod +x deploy/k3s/airgap/scripts/import-to-zot.sh
./deploy/k3s/airgap/scripts/import-to-zot.sh /mnt/usb/annumica/0.2.0
```

→ Sortie attendue :

```
==> Vérification SHA-256 des archives
backend.oci.tar: OK
frontend.oci.tar: OK
==> Registre cible : zot.airgap.lan
==> Version        : 0.2.0

==> Push backend.oci.tar → docker://zot.airgap.lan/annumica/backend:0.2.0
Getting image source signatures
Copying blob sha256:abc...
Writing manifest to image destination
==> Tag latest → docker://zot.airgap.lan/annumica/backend:latest
...
==> Vérification (Zot /v2/<repo>/tags/list)
  - annumica/backend:
      0.1.0
      0.2.0
      latest
  - annumica/frontend:
      0.1.0
      0.2.0
      latest

[ok] Import terminé. ArgoCD Image Updater détectera 0.2.0 sous 2 min.
```

> **Note** : le script pousse aussi le tag mobile `:latest`. Si tu n'en
> veux pas, commente les 6 lignes "Tag latest" dans le script.

### 5.1 Si Zot est en HTTP plat (pas de TLS)

Remplacer dans le script :
```bash
--dest-tls-verify=true
```
par :
```bash
--dest-tls-verify=false
```
ET utiliser `--src-tls-verify=false` si la source est aussi HTTP (rare ici).

### 5.2 Si Zot a un certificat auto-signé

Ajouter au script `skopeo copy` :
```bash
--dest-cert-dir=/etc/ssl/certs/zot   # dossier contenant le CA
```

---

## 6. Étape 4 — Vérification et déploiement automatique

Aucune action humaine sur Gitea ou k3s n'est requise. L'enchaînement est :

```
T+0     skopeo push 0.2.0 → Zot
T+0..2  ArgoCD Image Updater poll Zot
T+2     Détecte 0.2.0 > 0.1.0 (stratégie semver, allow-tags ^\d+\.\d+\.\d+$)
T+2     Commit Gitea: chore(image-update): Updates backend → 0.2.0
T+2..5  ArgoCD core poll Gitea
T+5     ArgoCD sync l'Application annumica
T+5..6  k3s RollingUpdate des deux Deployments (maxUnavailable: 0)
T+6     Nouvelle version en ligne
```

Latence totale **~5-6 minutes** sans webhook, **~1-2 min** avec webhook Gitea → ArgoCD (§8.5 du guide ArgoCD).

### Vérifier le déploiement

```bash
# Sur le poste ops air-gap (kubectl pointé sur k3s)
kubectl -n annumica get deploy -o wide
kubectl -n annumica rollout status deploy/annumica-backend
kubectl -n annumica rollout status deploy/annumica-frontend

# La version pointée
kubectl -n annumica get deploy annumica-backend -o jsonpath='{.spec.template.spec.containers[0].image}'
# zot.airgap.lan/annumica/backend:0.2.0
```

### Forcer un cycle court (utile pour debug)

```bash
# Recharger Image Updater (vide ses caches)
kubectl -n argocd rollout restart deploy/argocd-image-updater

# Forcer un sync ArgoCD
kubectl -n argocd patch app annumica --type merge \
  -p '{"operation":{"sync":{"prune":true,"selfHeal":true}}}'
```

---

## 7. Première installation — comment amorcer sans aucune image dans Zot ?

Au tout premier déploiement, l'Application ArgoCD référence un tag d'image
qui n'existe pas encore. Solution :

### 7.1 Importer d'abord une image initiale

```bash
# Réseau A
./deploy/k3s/airgap/scripts/build-and-export.sh 0.1.0 zot.airgap.lan ./airgap-bundle
# transfert USB
# Réseau B
./deploy/k3s/airgap/scripts/import-to-zot.sh /mnt/usb/annumica/0.1.0
```

### 7.2 Initialiser `kustomization.yaml` sur la bonne version

Avant le premier `kubectl apply -f deploy/k3s/argocd/application.yaml`,
remplace les placeholders dans `deploy/k3s/manifests/kustomization.yaml` :

```yaml
images:
  - name: REGISTRY/annumica-backend
    newName: zot.airgap.lan/annumica/backend
    newTag: 0.1.0
  - name: REGISTRY/annumica-frontend
    newName: zot.airgap.lan/annumica/frontend
    newTag: 0.1.0
```

Commit + push sur Gitea (réseau B).

### 7.3 Créer l'Application ArgoCD

```bash
kubectl apply -f deploy/k3s/argocd/application.yaml
```

ArgoCD va cloner Gitea, kustomize, pull les images depuis Zot (LAN OK), déployer. À partir de là, le cycle "build A → USB → import B → Image Updater" prend le relais pour toutes les versions suivantes.

---

## 8. Rollback et gestion des versions

### 8.1 Rollback à une version antérieure

Comme les images restent dans Zot (rien n'est supprimé automatiquement) et les commits Git de bumps sont versionnés, le rollback est immédiat :

```bash
# Lister les versions déployées (commits du repo)
git -C <local-clone-of-gitea-repo> log --oneline deploy/k3s/manifests/kustomization.yaml

# Revert vers une révision précise
git -C <local-clone-of-gitea-repo> revert <SHA-du-bump-fautif>
git -C <local-clone-of-gitea-repo> push origin main
```

→ ArgoCD voit le revert, déploie la version précédente.

### 8.2 Empêcher Image Updater de remonter immédiatement

Image Updater suit la stratégie `semver` + `allow-tags`. Tant qu'on revert
vers une version **inférieure**, il ne re-bumpera pas automatiquement
parce qu'il ne considère que les versions strictement supérieures à la
valeur courante dans kustomization.yaml.

Pour bloquer temporairement Image Updater sur une image précise :

```yaml
# dans l'annotation de l'Application
argocd-image-updater.argoproj.io/backend.update-strategy: semver
argocd-image-updater.argoproj.io/backend.allow-tags: regexp:^never-match$   # gel
```

### 8.3 Nettoyage Zot

Zot a une option de garbage collection. Pour purger les vieilles images :

```bash
# Sur le serveur Zot
zot scrub --config /etc/zot/config.json
# ou via l'extension search
curl -X DELETE -u $ZOT_USER:$ZOT_TOKEN \
  https://zot.airgap.lan/v2/annumica/backend/manifests/<digest-de-l-ancienne-version>
```

Ne pas supprimer les images encore référencées dans des commits Git
"actifs" (cf. politique de rétention de ton ops).

---

## 9. Diagnostic

| Symptôme | Cause probable | Investigation |
|---|---|---|
| `skopeo copy` échoue côté A | Docker daemon arrêté ou image absente | `docker images annumica-backend` |
| `sha256sum -c` échoue côté B | Corruption USB | Réexporter, retransférer. Préférer ext4/exFAT, éviter FAT32 |
| `skopeo copy` échoue en `401 Unauthorized` | `ZOT_USER`/`ZOT_TOKEN` mal exportés | `echo $ZOT_USER` ; vérifier scope du token dans Zot |
| `skopeo copy` échoue en `x509: certificate signed by unknown authority` | TLS auto-signé | Ajouter `--dest-tls-verify=false` ou copier le CA dans `/etc/ssl/certs` |
| Image dans Zot mais Image Updater ne la voit pas | Token Image Updater sans accès au repo | Logs `kubectl -n argocd logs deploy/argocd-image-updater` |
| Image Updater commit mais ArgoCD ne sync pas | ArgoCD ne voit pas Gitea | Tester `kubectl -n argocd exec deploy/argocd-repo-server -- git ls-remote <url>` |
| Pods en `ImagePullBackOff` | `imagePullSecrets` `zot-pull` mal configuré dans le namespace `annumica` | `kubectl -n annumica describe pod` |
| Image trop volumineuse | Vite a inclus des dépendances inutiles côté frontend ; backend n'a pas pruned dev deps | Re-vérifier les Dockerfiles : multi-stage + `npm prune --omit=dev` |

### Inspecter une archive OCI sans la pousser

```bash
skopeo inspect oci-archive:backend.oci.tar
skopeo list-tags oci-archive:backend.oci.tar   # une seule tag par archive
```

### Comparer ce qui est dans Zot vs dans le bundle

```bash
# Dans le bundle
jq '.images[] | "\(.target_repo):\(.target_tag) (\(.size_bytes) bytes)"' MANIFEST.json

# Dans Zot
curl -s -u $ZOT_USER:$ZOT_TOKEN \
  https://zot.airgap.lan/v2/annumica/backend/tags/list | jq
```

---

## Annexe — Fichiers fournis

| Fichier | Rôle |
|---|---|
| [scripts/build-and-export.sh](scripts/build-and-export.sh) | Bash/Linux/WSL : build + export OCI compact (utilise skopeo) |
| [scripts/build-and-export.ps1](scripts/build-and-export.ps1) | PowerShell/Windows : build + `docker save` (sans skopeo) |
| [scripts/import-to-zot.sh](scripts/import-to-zot.sh) | Bash : importe le bundle USB dans Zot via skopeo |

Pour le workflow GitOps + ArgoCD (sans le côté air-gap), voir
[`deploy/k3s/argocd/README.md`](../argocd/README.md).

Pour le déploiement k3s standard, voir [`deploy/k3s/README.md`](../README.md).
