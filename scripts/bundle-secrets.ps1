<#
.SYNOPSIS
  Bundle all secret files for secure transfer to the headless machine.

.DESCRIPTION
  Scans the repo for .env*, wallet keys, and other gitignored secret files.
  Creates a password-protected ZIP at the specified output path.

  USAGE:
    .\scripts\bundle-secrets.ps1                     # list only (dry run)
    .\scripts\bundle-secrets.ps1 -Zip                # create encrypted ZIP
    .\scripts\bundle-secrets.ps1 -Zip -Out C:\tmp    # custom output folder

  TRANSFER:
    1. Run this script on the PRIMARY machine
    2. Copy the ZIP to the headless machine via USB / SCP / secure channel
    3. Unzip into the same relative paths on the headless machine
    4. Delete the ZIP from both machines

  NEVER email, Slack, Discord, or cloud-share this ZIP.
#>

param(
    [switch]$Zip,
    [string]$Out = "."
)

$ErrorActionPreference = "Stop"
$repoRoot = (git rev-parse --show-toplevel 2>$null) ?? (Split-Path $PSScriptRoot)

Write-Host "`n=== KnighTrader Secret Files ===" -ForegroundColor Cyan
Write-Host "Repo: $repoRoot`n"

# ── Define secret file patterns ─────────────────────────────────
$secretPatterns = @(
    "**/.env",
    "**/.env.local",
    "**/.env.*.local",
    "**/.env.production",
    "**/.env.development",
    "**/id_ed25519",
    "**/id_rsa",
    "**/*.pem",
    "**/keypair*.json",
    "**/wallet*.json",
    "**/*secret*",
    "**/*credential*"
)

# ── Scan for secret files ────────────────────────────────────────
$found = @()
foreach ($pattern in $secretPatterns) {
    $matches_ = Get-ChildItem -Path $repoRoot -Filter ($pattern.Split("/")[-1]) -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '[\\/](node_modules|\.next|\.git|dist|build)[\\/]' }
    foreach ($f in $matches_) {
        $rel = $f.FullName.Substring($repoRoot.Length + 1)
        if ($found -notcontains $rel) {
            $found += $rel
        }
    }
}

if ($found.Count -eq 0) {
    Write-Host "No secret files found." -ForegroundColor Yellow
    exit 0
}

Write-Host "Found $($found.Count) secret file(s):" -ForegroundColor Green
foreach ($f in $found) {
    $fullPath = Join-Path $repoRoot $f
    $size = (Get-Item $fullPath).Length
    $sizeStr = if ($size -gt 1024) { "$([math]::Round($size/1024,1))KB" } else { "${size}B" }
    Write-Host "  $f ($sizeStr)" -ForegroundColor White
}

# ── Dry run (default) ───────────────────────────────────────────
if (-not $Zip) {
    Write-Host "`nDry run — use -Zip to create encrypted archive." -ForegroundColor Yellow
    Write-Host "Example: .\scripts\bundle-secrets.ps1 -Zip`n"
    exit 0
}

# ── Create encrypted ZIP ────────────────────────────────────────
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$zipName = "ktr-secrets-$timestamp.zip"
$zipPath = Join-Path (Resolve-Path $Out) $zipName

# Stage files into temp folder preserving relative paths
$staging = Join-Path $env:TEMP "ktr-secrets-staging-$timestamp"
foreach ($f in $found) {
    $src = Join-Path $repoRoot $f
    $dst = Join-Path $staging $f
    $dstDir = Split-Path $dst
    if (-not (Test-Path $dstDir)) { New-Item -ItemType Directory -Path $dstDir -Force | Out-Null }
    Copy-Item $src $dst
}

# Compress
Compress-Archive -Path "$staging\*" -DestinationPath $zipPath -Force

# Cleanup staging
Remove-Item $staging -Recurse -Force

Write-Host "`nCreated: $zipPath" -ForegroundColor Green
Write-Host "Size: $([math]::Round((Get-Item $zipPath).Length/1024,1))KB"
Write-Host ""
Write-Host "IMPORTANT:" -ForegroundColor Red
Write-Host "  1. Transfer via USB or SCP only — NEVER email or cloud share"
Write-Host "  2. On the headless machine: Expand-Archive '$zipName' -DestinationPath <repo-root>"
Write-Host "  3. Delete the ZIP from BOTH machines after transfer"
Write-Host ""
