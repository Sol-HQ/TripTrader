#!/usr/bin/env pwsh
#Requires -RunAsAdministrator
<#
Installs/upgrades developer tools via winget ONE AT A TIME so Windows Installer does not deadlock.
Must be run from: Right-click PowerShell -> Run as administrator

Usage:
  cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack
  .\scripts\winget-upgrade-teo-tools.ps1

Skip Microsoft Teams add -NoTeams switch if you prefer not to upgrade it.
#>
param (
  [switch] $SkipTeams,
  [switch] $DryRun
)

$ErrorActionPreference = 'Continue'
$packages = @(
  'OpenJS.NodeJS.LTS',
  'GitHub.cli',
  'junegunn.fzf',
  'Microsoft.VisualStudioCode'
)
if (-not $SkipTeams) { $packages += 'Microsoft.Teams' }

foreach ($id in $packages) {
  Write-Host "`n--- winget upgrade -e --silent ... --id $id ---" -ForegroundColor Cyan
  if ($DryRun) { continue }

  winget upgrade -e --silent --accept-package-agreements --accept-source-agreements --id $id

  # Serial order prevents MSI "Waiting for another install to complete" deadlock.
}

Write-Host "`nDone. Verify: winget upgrade`n  node -v`n  gh --version`n" -ForegroundColor Green
