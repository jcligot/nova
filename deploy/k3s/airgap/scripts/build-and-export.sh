#!/usr/bin/env bash
# ----------------------------------------------------------------------------
# Annumica — étape ONLINE
#
# Construit les images Annumica et les exporte en archives OCI (un fichier
# par image) prêtes à être transférées via USB vers le réseau air-gap.
#
# Pré-requis :
#   - docker (build)
#   - skopeo (export OCI). Installation :
#       Linux  : apt install skopeo  /  dnf install skopeo
#       macOS  : brew install skopeo
#       Windows: WSL2 + Linux ci-dessus
#   - exécution depuis la RACINE du dépôt (contexte de build = .)
#
# Usage :
#   ./deploy/k3s/airgap/scripts/build-and-export.sh <VERSION> <REGISTRY_FQDN> [OUTDIR]
#
# Exemple :
#   ./deploy/k3s/airgap/scripts/build-and-export.sh 0.2.0 zot.airgap.lan ./airgap-bundle
#
# Produit :
#   <OUTDIR>/<VERSION>/
#       backend.oci.tar              archive OCI du backend
#       frontend.oci.tar             archive OCI du frontend
#       MANIFEST.json                inventaire (digest, taille, repo, tag)
#       checksums.sha256             SHA-256 des deux .tar
#       README.txt                   instructions pour l'opérateur côté air-gap
# ----------------------------------------------------------------------------
set -euo pipefail

VERSION="${1:?VERSION manquant — ex. 0.2.0}"
REGISTRY="${2:?REGISTRY_FQDN manquant — ex. zot.airgap.lan}"
OUTDIR="${3:-./airgap-bundle}"

BACKEND_REPO="annumica/backend"
FRONTEND_REPO="annumica/frontend"

BACKEND_LOCAL_TAG="annumica-backend:${VERSION}"
FRONTEND_LOCAL_TAG="annumica-frontend:${VERSION}"

DEST="${OUTDIR}/${VERSION}"
mkdir -p "${DEST}"

# Vérifications outillage --------------------------------------------------
need() { command -v "$1" >/dev/null 2>&1 || { echo "[error] '$1' non trouvé. $2" >&2; exit 1; }; }
need docker  "Installer Docker Desktop / docker-engine."
need skopeo  "Installer skopeo (apt/dnf/brew/scoop)."
need sha256sum "Disponible par défaut sur Linux/WSL ; sur macOS: brew install coreutils."

# Build ---------------------------------------------------------------------
echo "==> build backend ${BACKEND_LOCAL_TAG}"
docker build \
  -f deploy/k3s/Dockerfile.backend \
  -t "${BACKEND_LOCAL_TAG}" .

echo "==> build frontend ${FRONTEND_LOCAL_TAG}"
docker build \
  -f deploy/k3s/Dockerfile.frontend \
  -t "${FRONTEND_LOCAL_TAG}" .

# Export OCI ----------------------------------------------------------------
# skopeo copy docker-daemon: → oci-archive: produit un fichier .tar
# auto-contenu (manifest + layers déjà gzippées).  Beaucoup plus compact
# que `docker save` (qui exporte les layers non compressées).
export_image() {
  local local_tag="$1" archive_path="$2"
  echo "==> export ${local_tag} → ${archive_path}"
  skopeo copy --insecure-policy \
    "docker-daemon:${local_tag}" \
    "oci-archive:${archive_path}"
}

export_image "${BACKEND_LOCAL_TAG}"  "${DEST}/backend.oci.tar"
export_image "${FRONTEND_LOCAL_TAG}" "${DEST}/frontend.oci.tar"

# Checksums + manifest ------------------------------------------------------
echo "==> checksums"
(cd "${DEST}" && sha256sum backend.oci.tar frontend.oci.tar > checksums.sha256)

backend_digest=$(skopeo inspect --insecure-policy --raw "oci-archive:${DEST}/backend.oci.tar" \
                  | sha256sum | awk '{print "sha256:"$1}')
frontend_digest=$(skopeo inspect --insecure-policy --raw "oci-archive:${DEST}/frontend.oci.tar" \
                  | sha256sum | awk '{print "sha256:"$1}')
backend_size=$(stat -c%s "${DEST}/backend.oci.tar" 2>/dev/null || stat -f%z "${DEST}/backend.oci.tar")
frontend_size=$(stat -c%s "${DEST}/frontend.oci.tar" 2>/dev/null || stat -f%z "${DEST}/frontend.oci.tar")

cat > "${DEST}/MANIFEST.json" <<EOF
{
  "version": "${VERSION}",
  "registry": "${REGISTRY}",
  "created": "$(date -u +'%Y-%m-%dT%H:%M:%SZ')",
  "host": "$(hostname)",
  "images": [
    {
      "archive": "backend.oci.tar",
      "size_bytes": ${backend_size},
      "manifest_sha256": "${backend_digest}",
      "target_repo": "${BACKEND_REPO}",
      "target_tag": "${VERSION}"
    },
    {
      "archive": "frontend.oci.tar",
      "size_bytes": ${frontend_size},
      "manifest_sha256": "${frontend_digest}",
      "target_repo": "${FRONTEND_REPO}",
      "target_tag": "${VERSION}"
    }
  ]
}
EOF

cat > "${DEST}/README.txt" <<EOF
Bundle Annumica ${VERSION}
==========================

Pour l'opérateur côté air-gap :

  1. Branche la clé USB et copie ce dossier "${VERSION}/" en local.
  2. Vérifie l'intégrité :
       cd ${VERSION} && sha256sum -c checksums.sha256
     Doit afficher "OK" sur les 2 fichiers.
  3. Pousse les images dans Zot (${REGISTRY}) :
       ./import-to-zot.sh ${VERSION}
     (script fourni dans le dépôt sous deploy/k3s/airgap/scripts/)
  4. Vérifie que les tags sont visibles :
       curl -u <user>:<token> https://${REGISTRY}/v2/${BACKEND_REPO}/tags/list
       curl -u <user>:<token> https://${REGISTRY}/v2/${FRONTEND_REPO}/tags/list

  ArgoCD Image Updater prend le relais : il détecte les nouveaux tags
  semver, commit dans Gitea, ArgoCD redéploie automatiquement.

Contenu :
  $(cd "${DEST}" && ls -la | tail -n +2)
EOF

# Résumé --------------------------------------------------------------------
total_human=$(du -sh "${DEST}" | awk '{print $1}')
echo
echo "[ok] Bundle prêt :"
echo "     ${DEST}"
echo "     Taille totale : ${total_human}"
echo
echo "Étapes suivantes :"
echo "  1. Copier '${DEST}' sur clé USB."
echo "  2. Sur la machine air-gap, exécuter :"
echo "     ./deploy/k3s/airgap/scripts/import-to-zot.sh ${VERSION}"
