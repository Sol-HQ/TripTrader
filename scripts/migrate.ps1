# scripts/migrate.ps1 — Push Supabase migrations to your project
#
# Usage:
#   .\scripts\migrate.ps1                   # Dry run (preview SQL)
#   .\scripts\migrate.ps1 -Apply            # Apply migrations to linked project
#   .\scripts\migrate.ps1 -Status           # Show migration status
#   .\scripts\migrate.ps1 -NewMigration "add_alerts_table"  # Create new migration file
#
# Prerequisites:
#   1. Install Supabase CLI:  npm i -g supabase
#   2. Login:                 supabase login
#   3. Link your project:    supabase link --project-ref <ref>
#
# The migrations in supabase/migrations/ are applied in alphanumeric order.
# All migrations use IF NOT EXISTS / IF EXISTS guards for idempotency.

param(
    [switch]$Apply,
    [switch]$Status,
    [string]$NewMigration
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$migrationsDir = Join-Path $root "supabase" "migrations"

# Verify supabase CLI is installed
if (-not (Get-Command "supabase" -ErrorAction SilentlyContinue)) {
    Write-Host "`n[ERROR] Supabase CLI not found." -ForegroundColor Red
    Write-Host "  Install: npm i -g supabase" -ForegroundColor Yellow
    Write-Host "  Or:      scoop install supabase" -ForegroundColor Yellow
    exit 1
}

Push-Location $root
try {
    if ($NewMigration) {
        # Create a new timestamped migration file
        $timestamp = Get-Date -Format "yyyyMMddHHmmss"
        $safeName = $NewMigration -replace '[^a-zA-Z0-9_]', '_'
        $fileName = "${timestamp}_${safeName}.sql"
        $filePath = Join-Path $migrationsDir $fileName
        
        $template = @"
-- Migration: $NewMigration
-- Created: $(Get-Date -Format "yyyy-MM-dd HH:mm:ss")
--
-- ROLLBACK: <add rollback SQL here>

-- TODO: Add your migration SQL here

"@
        Set-Content -Path $filePath -Value $template -Encoding utf8
        Write-Host "`n[OK] Created migration: supabase/migrations/$fileName" -ForegroundColor Green
        Write-Host "  Edit the file, then run: .\scripts\migrate.ps1 -Apply" -ForegroundColor Cyan
        exit 0
    }
    
    if ($Status) {
        Write-Host "`n=== Migration Status ===" -ForegroundColor Cyan
        
        # List local migration files
        $files = Get-ChildItem $migrationsDir -Filter "*.sql" | Sort-Object Name
        Write-Host "`nLocal migrations ($($files.Count) files):" -ForegroundColor Yellow
        foreach ($f in $files) {
            $lines = (Get-Content $f.FullName | Measure-Object).Count
            Write-Host "  $($f.Name)  ($lines lines)" -ForegroundColor Gray
        }
        
        # Try to get remote status
        Write-Host "`nRemote status:" -ForegroundColor Yellow
        supabase migration list 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
        exit 0
    }

    if ($Apply) {
        Write-Host "`n=== Applying Migrations ===" -ForegroundColor Cyan
        Write-Host "Target: linked Supabase project" -ForegroundColor Yellow
        Write-Host ""
        
        supabase db push
        
        if ($LASTEXITCODE -eq 0) {
            Write-Host "`n[OK] All migrations applied successfully." -ForegroundColor Green
        } else {
            Write-Host "`n[ERROR] Migration failed. Check output above." -ForegroundColor Red
            exit 1
        }
        exit 0
    }

    # Default: dry run — show what would be applied
    Write-Host "`n=== Migration Dry Run ===" -ForegroundColor Cyan
    Write-Host "Showing SQL that would be applied (use -Apply to execute)`n" -ForegroundColor Yellow
    
    $files = Get-ChildItem $migrationsDir -Filter "*.sql" | Sort-Object Name
    foreach ($f in $files) {
        Write-Host "--- $($f.Name) ---" -ForegroundColor DarkCyan
        $content = Get-Content $f.FullName -Raw
        # Show first 20 lines as preview
        $preview = ($content -split "`n" | Select-Object -First 20) -join "`n"
        Write-Host $preview -ForegroundColor Gray
        $totalLines = ($content -split "`n").Count
        if ($totalLines -gt 20) {
            Write-Host "  ... ($($totalLines - 20) more lines)" -ForegroundColor DarkGray
        }
        Write-Host ""
    }
    
    Write-Host "Run with -Apply to execute against your Supabase project." -ForegroundColor Yellow
    Write-Host "Run with -Status to see remote migration state." -ForegroundColor Yellow
    
} finally {
    Pop-Location
}
