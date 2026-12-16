#!/usr/bin/env bash
# ----------------------------------------------------------------------------
# Annumica — étape AIR-GAP
#
# Importe les archives OCI produites par build-and-export.sh dans le
# registre Zot interne.
#
# Pré-requis :
#   - skopeo (apt install skopeo)
#   - jq
#   - accès réseau (HTTP/HTTPS) au Zot
#   - credentials Zot exportés dans l'environnement :
#       export ZOT_USER=annumica-ci
#       export ZOT_TOKEN=<password ou token>
#
# Usage :
#   ./import-to-zot.sh <BUNDLE_DIR>
#
# Exemple (USB montée sur /mnt/usb) :
#   ./import-to-zot.sh /mnt/usb/0.2.0
# ----------------------------------------------------------------------------
set -euo pipefail

BUNDLE_DIR="${1:?BUNDLE_DIR manquant — ex. /mnt/usb/0.2.0}"
MANIFEST="${BUNDLE_DIR}/MANIFEST.json"

[ -f "${MANIFEST}" ] || { echo "[error] MANIFEST.json introuvable dans ${BUNDLE_DIR}" >&2; exit 66; }
command -v skopeo >/dev/null || { echo "[error] skopeo manquant (apt install skopeo)"   >&2; exit 1; }
command -v jq     >/dev/null || { echo "[error] jq manquant (apt install jq)"          >&2; exit 1; }

: "${ZOT_USER:?ZOT_USER non défini}"
: "${ZOT_TOKEN:?ZOT_TOKEN non défini}"

# 1. Vérification intégrité --------------------------------------------------
echo "==> Vérification SHA-256 des archives"
(cd "${BUNDLE_DIR}" && sha256sum -c checksums.sha256)

# 2. Métadonnées --------------------------------------------------------------
REGISTRY=$(jq -r .registry "${MANIFEST}")
VERSION=$(jq  -r .version  "${MANIFEST}")
echo "==> Registre cible : ${REGISTRY}"
echo "==> Version        : ${VERSION}"

# 3. Push chaque image ------------------------------------------------------
jq -c '.images[]' "${MANIFEST}" | while read -r entry; do
  archive=$(echo "${entry}" | jq -r .archive)
  repo=$(echo "${entry}"    | jq -r .target_repo)
  tag=$(echo "${entry}"     | jq -r .target_tag)

  src="oci-archive:${BUNDLE_DIR}/${archive}"
  dst="docker://${REGISTRY}/${repo}:${tag}"

  echo
  echo "==> Push ${archive} → ${dst}"
  skopeo copy --insecure-policy \
    --dest-creds "${ZOT_USER}:${ZOT_TOKEN}" \
    --dest-tls-verify=true \
    "${src}" "${dst}"

  # Aussi taguer en :latest pour les éventuels consommateurs qui suivent
  # le tag mobile (à enlever si tu ne veux JAMAIS de tag mobile).
  dst_latest="docker://${REGISTRY}/${repo}:latest"
  echo "==> Tag latest → ${dst_latest}"
  skopeo copy --insecure-policy \
    --dest-creds "${ZOT_USER}:${ZOT_TOKEN}" \
    --dest-tls-verify=true \
    "${src}" "${dst_latest}"
done

# 4. Vérif côté Zot ---------------------------------------------------------
echo
echo "==> Vérification (Zot /v2/<repo>/tags/list)"
jq -r '.images[].target_repo' "${MANIFEST}" | sort -u | while read -r repo; do
  echo "  - ${repo}:"
  curl -fsS -u "${ZOT_USER}:${ZOT_TOKEN}" \
    "https://${REGISTRY}/v2/${repo}/tags/list" | jq -r '.tags[]?' | sed 's/^/      /'
done

echo
echo "[ok] Import terminé. ArgoCD Image Updater détectera ${VERSION} sous 2 min."
echo
echo "Pour forcer une évaluation immédiate :"
echo "  kubectl -n argocd rollout restart deploy/argocd-image-updater"
