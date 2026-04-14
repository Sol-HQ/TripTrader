# ────────────────────────────────────────────────────────────────
# KnighTrader — Ollama Bootstrap Script (Windows PowerShell)
#
# Run this ONCE to install Ollama + pull recommended models.
# After this, the agent chat will auto-detect Ollama as primary.
#
# Usage (run as Administrator):
#   .\scripts\bootstrap-ollama.ps1
# ────────────────────────────────────────────────────────────────

$ErrorActionPreference = "Stop"

Write-Host "`n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Cyan
Write-Host " KnighTrader — Ollama Bootstrap" -ForegroundColor Cyan
Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`n" -ForegroundColor Cyan

# ── Step 1: Check if Ollama is installed ──────────────────────

$ollamaExe = $null
$candidates = @(
  "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe",
  "$env:ProgramFiles\Ollama\ollama.exe",
  (Get-Command ollama -ErrorAction SilentlyContinue)?.Source
)

foreach ($c in $candidates) {
  if ($c -and (Test-Path $c)) {
    $ollamaExe = $c
    break
  }
}

if (-not $ollamaExe) {
  Write-Host "[!] Ollama not found. Installing..." -ForegroundColor Yellow
  Write-Host "    Download from: https://ollama.com/download/windows" -ForegroundColor Yellow
  Write-Host ""
  Write-Host "    After installing, re-run this script." -ForegroundColor Yellow
  Write-Host ""

  # Try winget install if available
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host "    Attempting winget install..." -ForegroundColor Yellow
    winget install Ollama.Ollama
    # Re-check
    $candidates | ForEach-Object {
      if ($_ -and (Test-Path $_)) { $ollamaExe = $_ }
    }
  }

  if (-not $ollamaExe) {
    Write-Host "`n[X] Ollama installation not detected. Please install manually and re-run." -ForegroundColor Red
    exit 1
  }
}

Write-Host "[OK] Ollama found at: $ollamaExe" -ForegroundColor Green

# ── Step 2: Ensure Ollama is running ─────────────────────────

$ollamaProcess = Get-Process "ollama*" -ErrorAction SilentlyContinue
if (-not $ollamaProcess) {
  Write-Host "[..] Starting Ollama server..." -ForegroundColor Yellow
  Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden
  Start-Sleep -Seconds 3
}

# Verify port 11434 is listening
$tcpTest = Test-NetConnection -ComputerName 127.0.0.1 -Port 11434 -WarningAction SilentlyContinue
if (-not $tcpTest.TcpTestSucceeded) {
  Write-Host "[X] Ollama server did not start. Check for port conflicts on 11434." -ForegroundColor Red
  exit 1
}
Write-Host "[OK] Ollama server running on port 11434" -ForegroundColor Green

# ── Step 3: Pull recommended models ──────────────────────────

Write-Host "`n── Pulling Models ──`n" -ForegroundColor Cyan

# Primary: Llama 3.1 8B (best balance of quality + speed for local)
Write-Host "[..] Pulling llama3.1 (8B) — primary model..." -ForegroundColor Yellow
& $ollamaExe pull llama3.1
Write-Host "[OK] llama3.1 ready" -ForegroundColor Green

# Optional: Phi-3 mini (faster, lighter, good for simple queries)
Write-Host "[..] Pulling phi3:mini (3.8B) — fast lightweight model..." -ForegroundColor Yellow
& $ollamaExe pull phi3:mini
Write-Host "[OK] phi3:mini ready" -ForegroundColor Green

# ── Step 4: Test with a KnighTrader-specific prompt ──────────

Write-Host "`n── Testing Model Quality ──`n" -ForegroundColor Cyan

$testPrompt = @"
You are KnighTrader AI, a trading assistant. Answer this precisely:
Q: What is the 3-wallet architecture and what is each wallet's purpose?
A:
"@

Write-Host "[..] Testing llama3.1 with KnighTrader prompt..." -ForegroundColor Yellow
$response = & $ollamaExe run llama3.1 $testPrompt 2>&1
Write-Host "[RESPONSE] $response" -ForegroundColor White
Write-Host ""

# ── Step 5: Verify .env.local has Ollama config ──────────────

$envPath = Join-Path $PSScriptRoot ".." "apps" "ops-console" ".env.local"
if (Test-Path $envPath) {
  $envContent = Get-Content $envPath -Raw
  if ($envContent -notmatch "OLLAMA_BASE_URL") {
    Write-Host "[!] Adding OLLAMA_BASE_URL to .env.local..." -ForegroundColor Yellow
    Add-Content -Path $envPath -Value "`nOLLAMA_BASE_URL=http://127.0.0.1:11434"
  }
  if ($envContent -notmatch "OLLAMA_MODEL") {
    Add-Content -Path $envPath -Value "OLLAMA_MODEL=llama3.1"
  }
  if ($envContent -notmatch "AGENT_PROVIDER") {
    Add-Content -Path $envPath -Value "AGENT_PROVIDER=ollama"
  }
  Write-Host "[OK] .env.local configured for Ollama" -ForegroundColor Green
} else {
  Write-Host "[!] .env.local not found at $envPath — create it and add:" -ForegroundColor Yellow
  Write-Host "    OLLAMA_BASE_URL=http://127.0.0.1:11434" -ForegroundColor White
  Write-Host "    OLLAMA_MODEL=llama3.1" -ForegroundColor White
  Write-Host "    AGENT_PROVIDER=ollama" -ForegroundColor White
}

# ── Step 6: List installed models ────────────────────────────

Write-Host "`n── Installed Models ──`n" -ForegroundColor Cyan
& $ollamaExe list

# ── Done ─────────────────────────────────────────────────────

Write-Host "`n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Green
Write-Host " Ollama Bootstrap Complete!" -ForegroundColor Green
Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Green
Write-Host ""
Write-Host " Primary model: llama3.1 (8B)" -ForegroundColor White
Write-Host " Fallback model: phi3:mini (3.8B)" -ForegroundColor White
Write-Host " Provider: http://127.0.0.1:11434" -ForegroundColor White
Write-Host " Priority: Ollama → Groq → GitHub → OpenAI" -ForegroundColor White
Write-Host ""
Write-Host " Start the dev server: pnpm --filter ops-console dev" -ForegroundColor Cyan
Write-Host " The agent chat will auto-detect Ollama as primary." -ForegroundColor Cyan
Write-Host ""
