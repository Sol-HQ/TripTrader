<#
.SYNOPSIS
    Headless machine health check — verifies all services, connections, keys,
    and communication channels between this machine and the primary.

.DESCRIPTION
    Run this on the HEADLESS machine to confirm everything is wired up correctly.
    It checks: Git, Node, pnpm, Ollama, SSH, Agent Gateway, Supabase connectivity,
    primary machine reachability, secret file presence, and wallet key absence.

.EXAMPLE
    .\scripts\headless-health-check.ps1
    .\scripts\headless-health-check.ps1 -PrimaryIP 192.168.100.116
#>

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
        "FAIL" { Write-Host "  [FAIL] $Name — $Detail" -ForegroundColor Red; $script:fail++ }
        "WARN" { Write-Host "  [WARN] $Name — $Detail" -ForegroundColor Yellow; $script:warn++ }
        "INFO" { Write-Host "  [INFO] $Name — $Detail" -ForegroundColor Cyan }
    }
}

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  KNIGHTRADER HEADLESS — HEALTH CHECK" -ForegroundColor Cyan
Write-Host "  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

# ─── SECTION 1: Core Tools ───────────────────────────────────────────────────

Write-Host "── 1. CORE TOOLS ──" -ForegroundColor White

# Git
try {
    $gitVer = git --version 2>&1
    Write-Check "Git" "PASS" "$gitVer"
} catch {
    Write-Check "Git" "FAIL" "Not installed"
}

# Node.js
try {
    $nodeVer = node --version 2>&1
    Write-Check "Node.js" "PASS" "$nodeVer"
} catch {
    Write-Check "Node.js" "FAIL" "Not installed"
}

# pnpm
try {
    $pnpmVer = pnpm --version 2>&1
    Write-Check "pnpm" "PASS" "v$pnpmVer"
} catch {
    Write-Check "pnpm" "FAIL" "Not installed — run: npm i -g pnpm"
}

# PowerShell version
Write-Check "PowerShell" "INFO" "v$($PSVersionTable.PSVersion)"

Write-Host ""

# ─── SECTION 2: Git Repository ───────────────────────────────────────────────

Write-Host "── 2. GIT REPOSITORY ──" -ForegroundColor White

$repoRoot = git rev-parse --show-toplevel 2>&1
if ($LASTEXITCODE -eq 0) {
    Write-Check "Repo root" "PASS" "$repoRoot"

    $branch = git branch --show-current 2>&1
    Write-Check "Branch" "INFO" "$branch"

    $headCommit = git log --oneline -1 2>&1
    Write-Check "HEAD" "INFO" "$headCommit"

    $dirty = git status --porcelain 2>&1
    if ($dirty) {
        $count = ($dirty | Measure-Object).Count
        Write-Check "Working tree" "WARN" "$count uncommitted change(s)"
    } else {
        Write-Check "Working tree" "PASS" "Clean"
    }

    # Check remote
    $remote = git remote get-url origin 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Check "Remote origin" "PASS" "$remote"
    } else {
        Write-Check "Remote origin" "FAIL" "No remote configured"
    }
} else {
    Write-Check "Git repo" "FAIL" "Not inside a git repository"
}

Write-Host ""

# ─── SECTION 3: Services ─────────────────────────────────────────────────────

Write-Host "── 3. SERVICES ──" -ForegroundColor White

# SSH Server
$sshService = Get-Service -Name sshd -ErrorAction SilentlyContinue
if ($sshService -and $sshService.Status -eq "Running") {
    Write-Check "SSH Server (sshd)" "PASS" "Running"
} elseif ($sshService) {
    Write-Check "SSH Server (sshd)" "FAIL" "Installed but $($sshService.Status)"
} else {
    Write-Check "SSH Server (sshd)" "FAIL" "Not installed — run bootstrap-headless.ps1"
}

# Ollama
try {
    $ollamaResp = Invoke-RestMethod -Uri "http://127.0.0.1:$OllamaPort/api/tags" -TimeoutSec 3 -ErrorAction Stop
    $modelCount = ($ollamaResp.models | Measure-Object).Count
    $modelNames = ($ollamaResp.models | ForEach-Object { $_.name }) -join ", "
    Write-Check "Ollama" "PASS" "$modelCount model(s): $modelNames"
} catch {
    Write-Check "Ollama" "FAIL" "Not responding on :$OllamaPort — run: ollama serve"
}

# Agent Gateway
try {
    $gwResp = Invoke-RestMethod -Uri "http://127.0.0.1:$GatewayPort/api/health" -TimeoutSec 3 -ErrorAction Stop
    Write-Check "Agent Gateway" "PASS" "Running on :$GatewayPort"
} catch {
    # Check if the process is at least running
    $gwProc = Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object {
        try { (Get-NetTCPConnection -OwningProcess $_.Id -ErrorAction SilentlyContinue).LocalPort -contains $GatewayPort } catch { $false }
    }
    if ($gwProc) {
        Write-Check "Agent Gateway" "WARN" "Process found but /health not responding"
    } else {
        Write-Check "Agent Gateway" "WARN" "Not running — start with: cd services/agent-gateway; pnpm dev"
    }
}

# VS Code Tunnel
$tunnelService = Get-Service -Name "code-tunnel*" -ErrorAction SilentlyContinue
if ($tunnelService -and $tunnelService.Status -eq "Running") {
    Write-Check "VS Code Tunnel" "PASS" "Running as service"
} else {
    $tunnelProc = Get-Process -Name "code" -ErrorAction SilentlyContinue
    if ($tunnelProc) {
        Write-Check "VS Code Tunnel" "PASS" "VS Code running (tunnel may be active)"
    } else {
        Write-Check "VS Code Tunnel" "WARN" "Not detected — run: code tunnel service install"
    }
}

Write-Host ""

# ─── SECTION 4: Environment & Secrets ─────────────────────────────────────────

Write-Host "── 4. ENVIRONMENT & SECRETS ──" -ForegroundColor White

# Check .env files exist
$envFiles = @(
    @{ Path = ".env.local"; Desc = "Root .env.local" },
    @{ Path = ".env"; Desc = "Root .env" },
    @{ Path = "services/agent-gateway/.env"; Desc = "Gateway .env" }
)

$foundEnvFile = $false
foreach ($ef in $envFiles) {
    if (Test-Path $ef.Path) {
        Write-Check $ef.Desc "PASS" "Found"
        $foundEnvFile = $true

        # Check for required keys (names only, never values)
        $content = Get-Content $ef.Path -Raw
        $requiredKeys = @("SUPABASE", "AGENT_GATEWAY_KEY")
        foreach ($key in $requiredKeys) {
            if ($content -match $key) {
                Write-Check "  $($ef.Desc) has $key" "PASS"
            } else {
                Write-Check "  $($ef.Desc) has $key" "WARN" "Key not found — may be in another file"
            }
        }
    }
}

if (-not $foundEnvFile) {
    Write-Check "Environment files" "FAIL" "No .env / .env.local found — secrets not configured"
}

# CRITICAL: Verify NO wallet keys on this machine
Write-Host ""
Write-Host "── 4b. WALLET KEY ABSENCE CHECK (CRITICAL) ──" -ForegroundColor White

$dangerPatterns = @("TRADING_WALLET_PRIVATE_KEY", "PRIVATE_KEY", "wallet.json", "keypair.json")
$dangerFound = $false

foreach ($pattern in $dangerPatterns) {
    $hits = Get-ChildItem -Path . -Recurse -File -Include "*.env*", "*.json", "*.ts", "*.js" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch "node_modules|\.git|\.next" } |
        Select-String -Pattern $pattern -SimpleMatch -ErrorAction SilentlyContinue |
        Where-Object { $_.Line -notmatch "^#|^//|\.example|NEVER|should NEVER|do NOT" }

    if ($hits) {
        foreach ($hit in $hits) {
            # Don't flag .env.example files or comments
            if ($hit.Path -match "\.example" -or $hit.Line.Trim().StartsWith("#") -or $hit.Line.Trim().StartsWith("//")) {
                continue
            }
            Write-Check "DANGER: $pattern" "FAIL" "Found in $($hit.Path):$($hit.LineNumber)"
            $dangerFound = $true
        }
    }
}

if (-not $dangerFound) {
    Write-Check "No wallet keys on this machine" "PASS" "Clean — no private keys found"
}

Write-Host ""

# ─── SECTION 5: Network Connectivity ─────────────────────────────────────────

Write-Host "── 5. NETWORK CONNECTIVITY ──" -ForegroundColor White

# This machine's IP
$myIP = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.InterfaceAlias -notmatch "Loopback" -and $_.IPAddress -notmatch "^169\."
} | Select-Object -First 1).IPAddress

Write-Check "This machine IP" "INFO" "$myIP"

# Primary machine connectivity
if ($PrimaryIP) {
    $primaryReachable = Test-Connection -ComputerName $PrimaryIP -Count 1 -Quiet -TimeoutSeconds 3
    if ($primaryReachable) {
        Write-Check "Primary machine ($PrimaryIP)" "PASS" "Reachable"
    } else {
        Write-Check "Primary machine ($PrimaryIP)" "FAIL" "Cannot reach $PrimaryIP"
    }
} else {
    # Auto-discover: find other devices on our subnet
    $subnet = ($myIP -split '\.')[0..2] -join '.'
    $arpEntries = arp -a | Select-String $subnet | ForEach-Object {
        if ($_ -match "($subnet\.\d+)\s+([0-9a-f\-]+)\s+dynamic") {
            $matches[1]
        }
    } | Where-Object { $_ -ne $myIP -and $_ -notmatch "\.1$" -and $_ -notmatch "\.255$" }

    if ($arpEntries) {
        Write-Check "LAN peers found" "INFO" ($arpEntries -join ", ")
        foreach ($peer in $arpEntries) {
            $reachable = Test-Connection -ComputerName $peer -Count 1 -Quiet -TimeoutSeconds 2
            if ($reachable) {
                Write-Check "  Peer $peer" "PASS" "Reachable"

                # Check if it has port 3000 open (ops-console)
                try {
                    $tcp = New-Object System.Net.Sockets.TcpClient
                    $ar = $tcp.BeginConnect($peer, 3000, $null, $null)
                    $ok = $ar.AsyncWaitHandle.WaitOne(2000, $false)
                    if ($ok) {
                        Write-Check "    $peer :3000 (ops-console)" "PASS" "Open — likely the primary machine"
                    }
                    $tcp.Close()
                } catch {}
            }
        }
    } else {
        Write-Check "LAN peers" "WARN" "No peers found in ARP cache — try: -PrimaryIP <ip>"
    }
}

# Internet connectivity
try {
    $dns = Resolve-DnsName "github.com" -Type A -DnsOnly -ErrorAction Stop
    Write-Check "Internet (DNS)" "PASS" "github.com resolves"
} catch {
    Write-Check "Internet (DNS)" "FAIL" "Cannot resolve github.com"
}

# Supabase connectivity
$envContent = ""
foreach ($ef in @(".env.local", ".env", "services/agent-gateway/.env")) {
    if (Test-Path $ef) { $envContent += Get-Content $ef -Raw }
}

if ($envContent -match "SUPABASE_URL=(.+)" -or $envContent -match "NEXT_PUBLIC_SUPABASE_URL=(.+)") {
    $supaUrl = $matches[1].Trim()
    try {
        $supaResp = Invoke-WebRequest -Uri "$supaUrl/rest/v1/" -Method Head -TimeoutSec 5 -ErrorAction Stop
        Write-Check "Supabase" "PASS" "Reachable at $supaUrl"
    } catch {
        if ($_.Exception.Response.StatusCode -eq 401 -or $_.Exception.Response.StatusCode -eq 400) {
            Write-Check "Supabase" "PASS" "Reachable (auth required — expected)"
        } else {
            Write-Check "Supabase" "WARN" "URL found but connection issue — $($_.Exception.Message)"
        }
    }
} else {
    Write-Check "Supabase" "WARN" "No SUPABASE_URL found in environment files"
}

Write-Host ""

# ─── SECTION 6: Dependencies ─────────────────────────────────────────────────

Write-Host "── 6. DEPENDENCIES ──" -ForegroundColor White

if (Test-Path "node_modules") {
    Write-Check "node_modules" "PASS" "Installed"
} else {
    Write-Check "node_modules" "FAIL" "Missing — run: pnpm install"
}

if (Test-Path "pnpm-lock.yaml") {
    Write-Check "pnpm-lock.yaml" "PASS" "Present"
} else {
    Write-Check "pnpm-lock.yaml" "WARN" "Missing lockfile"
}

# Check gateway deps specifically
if (Test-Path "services/agent-gateway/node_modules") {
    Write-Check "Gateway node_modules" "PASS" "Installed"
} else {
    Write-Check "Gateway node_modules" "WARN" "Missing — run: cd services/agent-gateway; pnpm install"
}

Write-Host ""

# ─── SECTION 7: Key Files Present ────────────────────────────────────────────

Write-Host "── 7. KEY FILES ──" -ForegroundColor White

$keyFiles = @(
    "HEADLESS-IDENTITY.md",
    "HANDOFF.md",
    "AGENTS.md",
    "docs/architecture/cross-machine.md",
    "docs/architecture/agent-wiring.md",
    "services/agent-gateway/src/index.ts",
    "services/agent-gateway/src/agents/system-agent.ts",
    "services/agent-gateway/src/agents/project-agent.ts",
    "scripts/bootstrap-headless.ps1"
)

foreach ($kf in $keyFiles) {
    if (Test-Path $kf) {
        Write-Check $kf "PASS"
    } else {
        Write-Check $kf "FAIL" "Missing — run: git pull origin main"
    }
}

Write-Host ""

# ─── SUMMARY ─────────────────────────────────────────────────────────────────

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  RESULTS: $pass PASS / $warn WARN / $fail FAIL" -ForegroundColor $(if ($fail -gt 0) { "Red" } elseif ($warn -gt 0) { "Yellow" } else { "Green" })
Write-Host "============================================" -ForegroundColor Cyan

if ($fail -gt 0) {
    Write-Host ""
    Write-Host "  Fix the FAIL items above before proceeding." -ForegroundColor Red
    Write-Host "  If this is a fresh setup, run:" -ForegroundColor Red
    Write-Host "    .\scripts\bootstrap-headless.ps1" -ForegroundColor White
    Write-Host ""
    exit 1
} elseif ($warn -gt 0) {
    Write-Host ""
    Write-Host "  Warnings found — system is functional but check the items above." -ForegroundColor Yellow
    Write-Host ""
    exit 0
} else {
    Write-Host ""
    Write-Host "  All systems operational. Ready to receive work." -ForegroundColor Green
    Write-Host ""
    exit 0
}
