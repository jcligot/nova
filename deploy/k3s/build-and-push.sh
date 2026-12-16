#!/usr/bin/env bash
# ----------------------------------------------------------------------------
# Annumica — build des deux images de prod et push vers le registre.
#
# Conçu pour tourner sur le serveur de dev qui a Docker (et NON sur le
# poste Windows). Suppose que tu as déjà fait `git clone / git pull` du
# repo, et que tu es à la racine du dépôt au moment de l'exécution.
#
# Usage :
#   ./deploy/k3s/build-and-push.sh <REGISTRY_FQDN> [TAG] [--no-push]
#
# Exemples :
#   ./deploy/k3s/build-and-push.sh zot.airgap.lan
#       → build + push, tag = git short SHA, ET :latest
#
#   ./deploy/k3s/build-and-push.sh zot.airgap.lan 0.2.0
#       → build + push avec tag explicite 0.2.0 + :latest
#
#   ./deploy/k3s/build-and-push.sh zot.airgap.lan 0.2.0 --no-push
#       → build local uniquement, pas de push (utile pour tester)
#
# Pré-requis :
#   - docker (avec accès au socket)
#   - `docker login $REGISTRY` réalisé au préalable, ou variables
#     ZOT_USER / ZOT_TOKEN exportées dans l'environnement.
# ----------------------------------------------------------------------------
set -euo pipefail

REGISTRY="${1:?REGISTRY manquant. Ex: zot.airgap.lan}"
TAG="${2:-$(git rev-parse --short HEAD 2>/dev/null || echo dev)}"
NO_PUSH=0
[ "${3:-}" = "--no-push" ] && NO_PUSH=1

BACKEND_IMAGE="$REGISTRY/annumica/backend"
FRONTEND_IMAGE="$REGISTRY/annumica/frontend"

# Vérifs préalables -------------------------------------------------------
command -v docker >/dev/null 2>&1 || { echo "[error] docker introuvable" >&2; exit 1; }
[ -f deploy/k3s/Dockerfile.backend  ] || { echo "[error] lance le script depuis la racine du dépôt" >&2; exit 1; }
[ -f deploy/k3s/Dockerfile.frontend ] || { echo "[error] Dockerfile frontend manquant" >&2; exit 1; }

# Auth registre (si NO_PUSH=0 et secrets fournis) -------------------------
if [ $NO_PUSH -eq 0 ] && [ -n "${ZOT_USER:-}" ] && [ -n "${ZOT_TOKEN:-}" ]; then
    echo "==> docker login $REGISTRY"
    echo "$ZOT_TOKEN" | docker login "$REGISTRY" -u "$ZOT_USER" --password-stdin
fi

# Build -------------------------------------------------------------------
echo
echo "==> build $BACKEND_IMAGE:$TAG"
docker build \
    -f deploy/k3s/Dockerfile.backend \
    -t "$BACKEND_IMAGE:$TAG" \
    -t "$BACKEND_IMAGE:latest" \
    .

echo
echo "==> build $FRONTEND_IMAGE:$TAG"
docker build \
    -f deploy/k3s/Dockerfile.frontend \
    -t "$FRONTEND_IMAGE:$TAG" \
    -t "$FRONTEND_IMAGE:latest" \
    .

# Push --------------------------------------------------------------------
if [ $NO_PUSH -eq 1 ]; then
    echo
    echo "[ok] Build terminé. Push ignoré (--no-push)."
    echo
    docker images | grep "annumica/" | sort
    exit 0
fi

echo
echo "==> push $BACKEND_IMAGE:$TAG"
docker push "$BACKEND_IMAGE:$TAG"
docker push "$BACKEND_IMAGE:latest"

echo
echo "==> push $FRONTEND_IMAGE:$TAG"
docker push "$FRONTEND_IMAGE:$TAG"
docker push "$FRONTEND_IMAGE:latest"

# Vérif post-push --------------------------------------------------------
echo
echo "==> Vérification dans Zot"
if [ -n "${ZOT_USER:-}" ] && [ -n "${ZOT_TOKEN:-}" ]; then
    for repo in annumica/backend annumica/frontend; do
        echo "  - $repo :"
        curl -fsS -u "$ZOT_USER:$ZOT_TOKEN" \
            "https://$REGISTRY/v2/$repo/tags/list" \
            | jq -r '.tags[]?' 2>/dev/null | sed 's/^/      /' || echo "      (jq absent ou erreur réseau — vérifier manuellement)"
    done
fi

echo
echo "[ok] Build + push terminés."
echo "    Backend  : $BACKEND_IMAGE:$TAG"
echo "    Frontend : $FRONTEND_IMAGE:$TAG"
