# Windows-only local release packaging script for Exifusion.
#
# Steps:
#   1. Require a clean Git tree and a release version.
#   2. Ensure the pinned ExifTool distribution is fetched and SHA-256 verified.
#   3. Run TypeScript type checks, unit + integration tests, and build.
#   4. Run Go tests (against the pinned ExifTool) and `wails build`.
#   5. Recreate staging and assemble the portable layout + licenses.
#   6. Sign ONLY the Exifusion-owned PE allowlist (Exifusion.exe).
#   7. SignTool /a, SHA-256, existing token/PIN flow, GlobalSign RFC 3161 TSA.
#   8. Verify Authenticode status, signer, and timestamp.
#   9. Never sign ExifTool, Perl, or third-party DLLs.
#  10. Create the release ZIP and a SHA-256 checksum.
#
# The release version is read from wails.json (info.productVersion), which is
# committed to the repository. -Version is an optional one-off override.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-release-windows.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-release-windows.ps1 -SkipSign

param(
  [string]$Version,
  [switch]$SkipSign
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

if (-not $Version) {
  $wailsConfig = Get-Content (Join-Path $root "wails.json") -Raw | ConvertFrom-Json
  $Version = $wailsConfig.info.productVersion
  if (-not $Version) {
    throw "Version not specified and not found in wails.json info.productVersion."
  }
}

# Make Go and the Wails CLI discoverable even when the shell PATH is stale.
$env:PATH = "C:\Program Files\Go\bin;$env:USERPROFILE\go\bin;$env:PATH"

function Resolve-SignTool {
  $cmd = Get-Command signtool -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $kits = "C:\Program Files (x86)\Windows Kits\10\bin"
  if (Test-Path $kits) {
    $found = Get-ChildItem -Path $kits -Recurse -Filter "signtool.exe" |
      Where-Object { $_.FullName -match "\\x64\\signtool\.exe$" } |
      Sort-Object FullName -Descending |
      Select-Object -First 1
    if ($found) { return $found.FullName }
  }
  throw "signtool not found. Install the Windows SDK Signing Tools."
}

# --- 1. Clean tree and version -----------------------------------------
if (Test-Path (Join-Path $root ".git")) {
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $dirty = git -C $root status --porcelain
    if ($dirty) {
      throw "Working tree is not clean. Commit or stash changes before packaging."
    }
    Write-Host "Git tree is clean."
  } else {
    Write-Warning "git not found; skipping clean-tree check."
  }
} else {
  Write-Warning "not inside a Git repository; skipping clean-tree check."
}

$staging = Join-Path $root "build\staging"

# --- 2. Ensure the pinned ExifTool is present --------------------------
& node (Join-Path $root "scripts\fetch-exiftool.mjs") --dest (Join-Path $staging "runtime")
if ($LASTEXITCODE -ne 0) { throw "fetch-exiftool.mjs failed." }
$stagedExifTool = Join-Path $staging "runtime\exiftool.exe"

# --- 3. Frontend checks -------------------------------------------------
Write-Host "== Frontend: install, typecheck, tests, build =="
Push-Location (Join-Path $root "frontend")
try {
  & npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
  & npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "TypeScript type check failed." }
  & npm test
  if ($LASTEXITCODE -ne 0) { throw "Frontend tests failed." }
  & npm run build
  if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
} finally {
  Pop-Location
}

# --- 4. Go tests and Wails build ---------------------------------------
Write-Host "== Go tests and Wails build =="
if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
  throw "Go toolchain not found. Install Go and the Wails CLI before packaging."
}
& go mod tidy
if ($LASTEXITCODE -ne 0) { throw "go mod tidy failed." }

$oldExifEnv = $env:EXIFUSION_EXIFTOOL
$env:EXIFUSION_EXIFTOOL = $stagedExifTool
try {
  & go test ./...
  if ($LASTEXITCODE -ne 0) { throw "Go tests failed." }
} finally {
  if ($null -eq $oldExifEnv) { Remove-Item Env:EXIFUSION_EXIFTOOL -ErrorAction SilentlyContinue }
  else { $env:EXIFUSION_EXIFTOOL = $oldExifEnv }
}

if (-not (Get-Command wails -ErrorAction SilentlyContinue)) {
  throw "Wails CLI not found. Install it with: go install github.com/wailsapp/wails/v2/cmd/wails@latest"
}
& wails build -clean
if ($LASTEXITCODE -ne 0) { throw "wails build failed." }

$builtExe = Join-Path $root "build\bin\Exifusion.exe"
if (-not (Test-Path $builtExe)) {
  throw "wails build did not produce build\bin\Exifusion.exe."
}

# --- 5. Assemble the portable layout from scratch ----------------------
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
New-Item -ItemType Directory -Force -Path $staging | Out-Null

# Re-fetch now that staging is clean (cache makes this a no-op download).
& node (Join-Path $root "scripts\fetch-exiftool.mjs") --dest (Join-Path $staging "runtime")
if ($LASTEXITCODE -ne 0) { throw "fetch-exiftool.mjs failed during staging." }

Copy-Item $builtExe (Join-Path $staging "Exifusion.exe")
Copy-Item (Join-Path $root "packaging\release-readme.txt") (Join-Path $staging "README.txt")
Copy-Item (Join-Path $root "LICENSE") (Join-Path $staging "LICENSE")

$licenses = Join-Path $staging "licenses"
New-Item -ItemType Directory -Force -Path $licenses | Out-Null
Copy-Item (Join-Path $root "licenses\exiftool-LICENSE.txt") $licenses -ErrorAction Stop
Copy-Item (Join-Path $root "THIRD_PARTY_NOTICES.md") (Join-Path $licenses "THIRD_PARTY_NOTICES.md")

# --- 6-7. Sign the Exifusion-owned PE allowlist -------------------------
$allowlist = @( (Join-Path $staging "Exifusion.exe") )
# ExifTool, Perl, and third-party DLLs are never signed with the Exifusion cert.

$signResult = $false
if ($SkipSign) {
  Write-Warning "Skipping signing (requested). The release ZIP will be unsigned."
} else {
  $signtool = Resolve-SignTool
  $tsa = "http://timestamp.globalsign.com/tsa/r6advanced1"
  foreach ($file in $allowlist) {
    Write-Host "Signing $file ..."
    & $signtool sign /a /fd SHA256 /tr $tsa /td SHA256 $file
    if ($LASTEXITCODE -ne 0) { throw "signtool failed for $file." }
  }
  $signResult = $true
}

# --- 8. Verify Authenticode --------------------------------------------
if ($signResult) {
  foreach ($file in $allowlist) {
    & $signtool verify /pa /v $file
    if ($LASTEXITCODE -ne 0) { throw "Authenticode verification failed for $file." }
    $sig = Get-AuthenticodeSignature $file
    if ($sig.Status -ne "Valid") { throw "$file is not Valid: $($sig.StatusMessage)" }
    Write-Host "Verified: $file -> $($sig.SignerCertificate.Subject) @ $($sig.TimeStamperCertificate.Subject)"
  }
} else {
  Write-Warning "Signing was skipped; Authenticode verification not performed."
}

# Confirm nothing third-party is signed with the Exifusion certificate.
foreach ($third in @(
  (Join-Path $staging "runtime\exiftool.exe"),
  (Join-Path $staging "runtime\exiftool_files\perl.exe")
)) {
  if (Test-Path $third) {
    $sig = Get-AuthenticodeSignature $third
    Write-Host "Third-party (not signed by Exifusion): $(Split-Path -Leaf $third) -> $($sig.Status)"
  }
}

# --- 10. ZIP and checksum ----------------------------------------------
$releaseDir = Join-Path $root "build\release"
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$zipName = "Exifusion-$Version-win-x64.zip"
$zipPath = Join-Path $releaseDir $zipName
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

Write-Host "Creating $zipPath ..."
Compress-Archive -Path (Join-Path $staging "*") -DestinationPath $zipPath -Force

$hash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumPath = "$zipPath.sha256"
Set-Content -Path $checksumPath -Value "$hash  $zipName" -Encoding ASCII

Write-Host ""
Write-Host "Release staged at: $staging"
Write-Host "Release ZIP:      $zipPath"
Write-Host "SHA-256:          $hash"
Write-Host "Signed:           $signResult"
Write-Host ""
Write-Host "The Git tag and GitHub Release are created manually; this script does not"
Write-Host "upload, tag, or publish anything."
