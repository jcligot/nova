# ----------------------------------------------------------------------------
# Annumica — étape ONLINE (variante PowerShell pour Windows sans WSL).
#
# Construit les images puis les exporte en .tar via `docker save` + gzip.
# Variante plus simple que skopeo, à utiliser si tu n'as pas WSL/skopeo sous
# la main. Inconvénient : ~30% plus volumineux qu'un OCI archive.
#
# Usage :
#   .\build-and-export.ps1 -Version 0.2.0 -Registry zot.airgap.lan [-OutDir .\airgap-bundle]
# ----------------------------------------------------------------------------
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)] [string] $Version,
  [Parameter(Mandatory=$true)] [string] $Registry,
  [Parameter(Mandatory=$false)] [string] $OutDir = '.\airgap-bundle'
)

$ErrorActionPreference = 'Stop'

$BackendRepo  = 'annumica/backend'
$FrontendRepo = 'annumica/frontend'

$BackendTag  = "annumica-backend:$Version"
$FrontendTag = "annumica-frontend:$Version"

$Dest = Join-Path $OutDir $Version
New-Item -ItemType Directory -Force -Path $Dest | Out-Null

# Tools check --------------------------------------------------------------
foreach ($cmd in 'docker') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Error "'$cmd' non trouvé. Installer Docker Desktop."
  }
}

# Build --------------------------------------------------------------------
Write-Host "==> build $BackendTag" -ForegroundColor Cyan
docker build -f deploy/k3s/Dockerfile.backend -t $BackendTag . | Out-Default
if ($LASTEXITCODE -ne 0) { throw "docker build backend failed" }

Write-Host "==> build $FrontendTag" -ForegroundColor Cyan
docker build -f deploy/k3s/Dockerfile.frontend -t $FrontendTag . | Out-Default
if ($LASTEXITCODE -ne 0) { throw "docker build frontend failed" }

# Tag avec le nom final pour conserver le repo dans le .tar
docker tag $BackendTag  "$Registry/$BackendRepo`:$Version"
docker tag $FrontendTag "$Registry/$FrontendRepo`:$Version"

# Export -------------------------------------------------------------------
$backendArchive  = Join-Path $Dest 'backend.docker.tar'
$frontendArchive = Join-Path $Dest 'frontend.docker.tar'

Write-Host "==> docker save → $backendArchive" -ForegroundColor Cyan
docker save -o $backendArchive  "$Registry/$BackendRepo`:$Version"
Write-Host "==> docker save → $frontendArchive" -ForegroundColor Cyan
docker save -o $frontendArchive "$Registry/$FrontendRepo`:$Version"

# Checksums ----------------------------------------------------------------
Write-Host '==> Calcul SHA-256' -ForegroundColor Cyan
$checksums = @()
foreach ($f in @($backendArchive, $frontendArchive)) {
  $hash = (Get-FileHash -Algorithm SHA256 $f).Hash.ToLower()
  $checksums += "$hash  $(Split-Path $f -Leaf)"
}
$checksums | Set-Content -Encoding ascii (Join-Path $Dest 'checksums.sha256')

# Manifest -----------------------------------------------------------------
$backendSize  = (Get-Item $backendArchive).Length
$frontendSize = (Get-Item $frontendArchive).Length
$manifest = @{
  version  = $Version
  registry = $Registry
  created  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  host     = $env:COMPUTERNAME
  format   = 'docker-save'
  images   = @(
    @{ archive='backend.docker.tar';  size_bytes=$backendSize;  target_repo=$BackendRepo;  target_tag=$Version }
    @{ archive='frontend.docker.tar'; size_bytes=$frontendSize; target_repo=$FrontendRepo; target_tag=$Version }
  )
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $Dest 'MANIFEST.json')

# Total --------------------------------------------------------------------
$totalMB = ((Get-ChildItem $Dest -File | Measure-Object Length -Sum).Sum / 1MB)
Write-Host ''
Write-Host "[ok] Bundle prêt : $Dest" -ForegroundColor Green
Write-Host ("    Taille totale : {0:N1} MB" -f $totalMB)
Write-Host ''
Write-Host "Étapes suivantes :"
Write-Host "  1. Copier '$Dest' sur clé USB."
Write-Host "  2. Sur la machine air-gap (Linux/skopeo) :"
Write-Host "     ./deploy/k3s/airgap/scripts/import-to-zot.sh <chemin-bundle>"
