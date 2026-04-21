<#
.SYNOPSIS
  One-shot Vercel env sync for the ops-console project.

.DESCRIPTION
  Reads a gitignored input file (default:
  apps/ops-console/.env.vercel-input) of KEY=VALUE lines and adds every
  non-empty, non-commented entry to Vercel across production, preview,
  and development. Already-present variables are skipped (or replaced
  when -Replace is passed).

  The companion template lives at:
    apps/ops-console/.env.vercel-additions.template

  Workflow:
    1. Copy the template:
         Copy-Item apps/ops-console/.env.vercel-additions.template `
                   apps/ops-console/.env.vercel-input
    2. Fill in real secrets in .env.vercel-input (it is gitignored).
    3. Dry-run first:
         powershell -File scripts/vercel-env-sync.ps1 -DryRun
    4. Push for real:
         powershell -File scripts/vercel-env-sync.ps1
    5. Redeploy:
         cd apps/ops-console; vercel --prod

.PARAMETER InputFile
  Path to the KEY=VALUE file. Defaults to
  apps/ops-console/.env.vercel-input.

.PARAMETER Environments
  Which Vercel envs to target. Defaults to production, preview, development.

.PARAMETER DryRun
  Print what would be pushed without actually touching Vercel.

.PARAMETER Replace
  If a var already exists in a target env, remove and re-add it. Without
  this flag, existing vars are left untouched and logged as skipped.

.EXAMPLE
  powershell -File scripts/vercel-env-sync.ps1 -DryRun

.EXAMPLE
  powershell -File scripts/vercel-env-sync.ps1 -Environments production -Replace
#>

[CmdletBinding()]
param(
  [string]$InputFile = 'apps/ops-console/.env.vercel-input',
  [string[]]$Environments = @('production', 'preview', 'development'),
  [switch]$DryRun,
  [switch]$Replace
)

# Continue on non-terminating errors; we check $LASTEXITCODE explicitly after
# each external call. Vercel CLI writes its banner to stderr, which trips Stop.
$ErrorActionPreference = 'Continue'

function Resolve-FromWorkspaceRoot([string]$rel) {
  if ([System.IO.Path]::IsPathRooted($rel)) { return $rel }
  $here = Split-Path -Parent $PSCommandPath
  $root = Split-Path -Parent $here
  return [System.IO.Path]::Combine($root, $rel)
}

$resolvedInput = Resolve-FromWorkspaceRoot $InputFile

if (-not (Test-Path -LiteralPath $resolvedInput)) {
  Write-Host "Input file not found: $resolvedInput" -ForegroundColor Red
  Write-Host ''
  Write-Host 'Create it from the committed template:' -ForegroundColor Yellow
  Write-Host '  Copy-Item apps/ops-console/.env.vercel-additions.template apps/ops-console/.env.vercel-input' -ForegroundColor Yellow
  Write-Host ''
  Write-Host 'Then fill in real values and re-run this script.' -ForegroundColor Yellow
  exit 1
}

# Verify Vercel CLI is on PATH.
$vercelCmd = Get-Command vercel -ErrorAction SilentlyContinue
if (-not $vercelCmd) {
  Write-Host 'Vercel CLI not found on PATH. Install it with: npm i -g vercel' -ForegroundColor Red
  exit 1
}

$consoleDir = Resolve-FromWorkspaceRoot 'apps/ops-console'
Push-Location $consoleDir
try {
  # List current env state per-environment so we can skip or replace.
  $existingByEnv = @{}
  foreach ($env in $Environments) {
    Write-Host "[sync] reading current $env env..." -ForegroundColor DarkGray
    $raw = & vercel env ls $env 2>&1 | Out-String
    $keys = @()
    foreach ($line in ($raw -split "`r?`n")) {
      if ($line -match '^\s+([A-Z_][A-Z0-9_]*)\s+Encrypted\s+') { $keys += $Matches[1] }
      elseif ($line -match '^\s+([A-Z_][A-Z0-9_]*)\s+Decrypted\s+') { $keys += $Matches[1] }
    }
    $existingByEnv[$env] = $keys
    Write-Host ("[sync]   found {0} vars already set in {1}" -f $keys.Count, $env) -ForegroundColor DarkGray
  }

  # Parse the input file.
  $entries = @()
  foreach ($line in Get-Content -LiteralPath $resolvedInput) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { continue }
    if ($t -notmatch '^([A-Z_][A-Z0-9_]*)=(.*)$') {
      Write-Host "[sync] skipping malformed line: $t" -ForegroundColor Yellow
      continue
    }
    $key = $Matches[1]
    $val = $Matches[2]
    if ($key.EndsWith('_SKIP_ON_VERCEL')) { continue }
    if ($val -eq '') {
      Write-Host "[sync] skipping $key (empty value)" -ForegroundColor DarkYellow
      continue
    }
    $entries += [pscustomobject]@{ Key = $key; Value = $val }
  }

  if ($entries.Count -eq 0) {
    Write-Host '[sync] nothing to push - all input lines were empty/commented.' -ForegroundColor Yellow
    return
  }

  Write-Host ''
  Write-Host ("[sync] {0} vars to consider across {1} env(s)" -f $entries.Count, $Environments.Count) -ForegroundColor Cyan
  if ($DryRun) {
    Write-Host '[sync] DRY RUN - no changes will be pushed' -ForegroundColor Yellow
  }
  Write-Host ''

  $added = 0; $skipped = 0; $replaced = 0; $failed = 0
  foreach ($e in $entries) {
    foreach ($env in $Environments) {
      $exists = $existingByEnv[$env] -contains $e.Key
      if ($exists -and -not $Replace) {
        Write-Host ("  - {0} [{1}] already present - skipping" -f $e.Key, $env) -ForegroundColor DarkGray
        $skipped++
        continue
      }

      if ($DryRun) {
        if ($exists) {
          Write-Host ("  ~ {0} [{1}] would be REPLACED" -f $e.Key, $env) -ForegroundColor Yellow
        } else {
          Write-Host ("  + {0} [{1}] would be ADDED" -f $e.Key, $env) -ForegroundColor Green
        }
        continue
      }

      try {
        if ($exists -and $Replace) {
          'y' | & vercel env rm $e.Key $env 2>&1 | Out-Null
          Write-Host ("  - {0} [{1}] removed" -f $e.Key, $env) -ForegroundColor DarkYellow
          $replaced++
        }
        $e.Value | & vercel env add $e.Key $env 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "vercel env add exited $LASTEXITCODE" }
        Write-Host ("  + {0} [{1}] added" -f $e.Key, $env) -ForegroundColor Green
        $added++
      } catch {
        Write-Host ("  ! {0} [{1}] FAILED: {2}" -f $e.Key, $env, $_.Exception.Message) -ForegroundColor Red
        $failed++
      }
    }
  }

  Write-Host ''
  Write-Host ("[sync] summary  added={0}  replaced={1}  skipped={2}  failed={3}" -f $added, $replaced, $skipped, $failed) -ForegroundColor Cyan
  if ($failed -gt 0) { exit 2 }
  if (-not $DryRun -and $added -gt 0) {
    Write-Host '[sync] redeploy to pick up new envs:  cd apps/ops-console; vercel --prod' -ForegroundColor Cyan
  }
} finally {
  Pop-Location
}
