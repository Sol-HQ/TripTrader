param(
    [string]$PrimaryIP = "",
    [int]$GatewayPort = 4400,
    [int]$OllamaPort = 11434
)

$ErrorActionPreference = "Continue"
$pass = 0
$fail = 0
$warn = 0

function Write-Check {
    param([string]$Name, [string]$Status, [string]$Detail = "")
    switch ($Status) {
        "PASS" { Write-Host "  [PASS] $Name" -ForegroundColor Green; $script:pass++ }
        "FAIL" { Write-Host "  [FAIL] $Name - $Detail" -ForegroundColor Red; $script:fail++ }
        "WARN" { Write-Host "  [WARN] $Name - $Detail" -ForegroundColor Yellow; $script:warn++ }
        default { Write-Host "  [INFO] $Name - $Detail" -ForegroundColor Cyan }
    }
}

function Test-Cmd {
    param([string]$Name, [string]$Cmd, [string]$CommandArgs = "--version")
    try {
        $result = & $Cmd $CommandArgs 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Check $Name "PASS" ($result | Select-Object -First 1)
        } else {
            Write-Check $Name "FAIL" "Command returned non-zero exit code"
        }
    } catch {
        Write-Check $Name "FAIL" "Not installed or not in PATH"
    }
}

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  KNIGHTRADER HEADLESS - HEALTH CHECK" -ForegroundColor Cyan
Write-Host "  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

Write-Host "-- 1. CORE TOOLS --" -ForegroundColor White
Test-Cmd "Git" "git"
Test-Cmd "Node.js" "node"
Test-Cmd "pnpm" "pnpm"
Write-Check "PowerShell" "INFO" "v$($PSVersionTable.PSVersion)"
Write-Host ""

Write-Host "-- 2. GIT REPOSITORY --" -ForegroundColor White
try {
    $repoRoot = git rev-parse --show-toplevel 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Check "Repo root" "PASS" $repoRoot
        $branch = git branch --show-current 2>&1
        Write-Check "Branch" "INFO" $branch
        $dirty = git status --porcelain 2>&1
        if ($dirty) {
            $count = ($dirty | Measure-Object).Count
            Write-Check "Working tree" "WARN" "$count uncommitted change(s)"
        } else {
            Write-Check "Working tree" "PASS" "Clean"
        }
    } else {
        Write-Check "Git repo" "FAIL" "Not inside a git repository"
    }
} catch {
    Write-Check "Git repo" "FAIL" "Unable to query git state"
}
Write-Host ""

Write-Host "-- 3. SERVICES --" -ForegroundColor White
try {
    Invoke-RestMethod -Uri "http://127.0.0.1:$OllamaPort/api/tags" -TimeoutSec 3 -ErrorAction Stop | Out-Null
    Write-Check "Ollama" "PASS" "Responding on :$OllamaPort"
} catch {
    Write-Check "Ollama" "WARN" "Not responding on :$OllamaPort"
}

try {
    Invoke-RestMethod -Uri "http://127.0.0.1:$GatewayPort/api/health" -TimeoutSec 3 -ErrorAction Stop | Out-Null
    Write-Check "Agent Gateway" "PASS" "Responding on :$GatewayPort"
} catch {
    Write-Check "Agent Gateway" "WARN" "Not responding on :$GatewayPort"
}

try {
    $svc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
        Write-Check "Cloudflared service" "PASS" "Running"
    } elseif ($svc) {
        Write-Check "Cloudflared service" "WARN" "Installed but $($svc.Status)"
    } else {
        Write-Check "Cloudflared service" "WARN" "Not installed as service"
    }
} catch {
    Write-Check "Cloudflared service" "WARN" "Unable to check service status"
}
Write-Host ""

Write-Host "-- 4. ENVIRONMENT --" -ForegroundColor White
$envFiles = @(".env.local", ".env", "services/agent-gateway/.env")
$foundEnv = $false
foreach ($f in $envFiles) {
    if (Test-Path $f) {
        Write-Check $f "PASS" "Found"
        $foundEnv = $true
    }
}
if (-not $foundEnv) {
    Write-Check "Environment files" "FAIL" "No .env/.env.local files found"
}

Write-Check "TRADING_HOST_API_BASE set" "INFO" ($(if ($env:TRADING_HOST_API_BASE) { "Yes" } else { "No (process env)" }))
Write-Check "TEO_OPS_CONSOLE_URL set" "INFO" ($(if ($env:TEO_OPS_CONSOLE_URL) { "Yes" } else { "No (process env)" }))
Write-Check "SITE_PIN set" "INFO" ($(if ($env:SITE_PIN) { "Yes" } else { "No (process env)" }))
Write-Host ""

Write-Host "-- 5. NETWORK --" -ForegroundColor White
try {
    Resolve-DnsName "github.com" -Type A -DnsOnly -ErrorAction Stop | Out-Null
    Write-Check "DNS" "PASS" "github.com resolves"
} catch {
    Write-Check "DNS" "FAIL" "Cannot resolve github.com"
}

if ($PrimaryIP) {
    if (Test-Connection -ComputerName $PrimaryIP -Count 1 -Quiet -TimeoutSeconds 3) {
        Write-Check "Primary machine ($PrimaryIP)" "PASS" "Reachable"
    } else {
        Write-Check "Primary machine ($PrimaryIP)" "WARN" "Not reachable"
    }
}
Write-Host ""

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  RESULTS: $pass PASS / $warn WARN / $fail FAIL" -ForegroundColor $(if ($fail -gt 0) { "Red" } elseif ($warn -gt 0) { "Yellow" } else { "Green" })
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

if ($fail -gt 0) { exit 1 }
exit 0

