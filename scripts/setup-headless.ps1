<#
.SYNOPSIS
    Master orchestrator — connect to headless machine and set it up from here.
.DESCRIPTION
    Run this FROM your primary workstation. It discovers the headless Ryzen on your
    LAN, establishes SSH, pushes the bootstrap script, runs it remotely, provisions
    Ollama with project context, and syncs your codebase. Each stage is idempotent —
    you can re-run safely if any stage fails.

    USAGE:
      .\setup-headless.ps1                          # Auto-discover + full setup
      .\setup-headless.ps1 -IP 192.168.1.100        # Skip discovery, known IP
      .\setup-headless.ps1 -Stage connect            # Run only one stage
      .\setup-headless.ps1 -Stage discover,connect   # Run specific stages
      .\setup-headless.ps1 -User chris -IP 192.168.1.100  # Specify user + IP

    STAGES (in order):
      discover  — Scan LAN for the headless machine
      connect   — Establish SSH and exchange keys
      push      — Copy bootstrap script + project to headless
      bootstrap — Run OS-level setup remotely (winget, Node, Rust, etc.)
      ollama    — Download model + feed project context
      verify    — Final health check of everything
#>

param(
    [string]$IP,
    [string]$User = $env:USERNAME,
    [string[]]$Stage = @("discover", "connect", "push", "bootstrap", "ollama", "verify"),
    [string]$RepoPath = "F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack",
    [string]$RemoteRepoPath = "F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack"
)

$ErrorActionPreference = "Continue"

function Write-Stage($name, $msg) {
    Write-Host "`n╔══════════════════════════════════════╗" -ForegroundColor Cyan
    Write-Host "║  STAGE: $name" -ForegroundColor Cyan
    Write-Host "║  $msg" -ForegroundColor White
    Write-Host "╚══════════════════════════════════════╝`n" -ForegroundColor Cyan
}

function Write-Ok($msg) { Write-Host "  ✓ $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  ⚠ $msg" -ForegroundColor Yellow }
function Write-Fail($msg) { Write-Host "  ✗ $msg" -ForegroundColor Red }

# Persist the headless host for future use
function Save-HeadlessHost($user, $ip) {
    $hostStr = "${user}@${ip}"
    [System.Environment]::SetEnvironmentVariable("HEADLESS_HOST", $hostStr, "User")
    $env:HEADLESS_HOST = $hostStr
    Write-Ok "HEADLESS_HOST saved: $hostStr (permanent)"
}

# ═══════════════════════════════════════════════════════════════
# STAGE 1: DISCOVER — Find the headless machine on LAN
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "discover" -and -not $IP) {
    Write-Stage "DISCOVER" "Scanning LAN for machines with SSH (port 22)..."

    # Get local subnet
    $localIP = (Get-NetIPAddress -AddressFamily IPv4 | 
        Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } |
        Select-Object -First 1).IPAddress

    if (-not $localIP) {
        Write-Fail "Could not determine local IP. Set -IP manually."
        exit 1
    }

    $subnet = ($localIP -split '\.')[0..2] -join '.'
    Write-Host "  Local IP: $localIP" -ForegroundColor White
    Write-Host "  Scanning: ${subnet}.1-254 for SSH..." -ForegroundColor White

    $found = @()
    $jobs = @()

    # Parallel scan — test port 22 on each IP
    1..254 | ForEach-Object {
        $targetIP = "${subnet}.$_"
        if ($targetIP -ne $localIP) {
            $jobs += Start-Job -ScriptBlock {
                param($ip)
                $tcp = New-Object System.Net.Sockets.TcpClient
                try {
                    $result = $tcp.BeginConnect($ip, 22, $null, $null)
                    $wait = $result.AsyncWaitHandle.WaitOne(300)
                    if ($wait -and $tcp.Connected) {
                        return $ip
                    }
                } catch {} finally { $tcp.Close() }
                return $null
            } -ArgumentList $targetIP
        }
    }

    Write-Host "  Scanning... (this takes ~30 seconds)" -ForegroundColor Gray
    $jobs | Wait-Job -Timeout 45 | Out-Null
    $found = $jobs | Receive-Job | Where-Object { $_ }
    $jobs | Remove-Job -Force

    if ($found.Count -eq 0) {
        Write-Warn "No SSH-enabled machines found on $subnet.0/24"
        Write-Host ""
        Write-Host "  This means either:" -ForegroundColor White
        Write-Host "    1. The headless machine isn't powered on" -ForegroundColor White
        Write-Host "    2. SSH isn't enabled yet (need to run bootstrap locally first)" -ForegroundColor White
        Write-Host "    3. Firewall is blocking port 22" -ForegroundColor White
        Write-Host ""
        Write-Host "  MANUAL FIRST-TIME SETUP:" -ForegroundColor Yellow
        Write-Host "    → Walk over to the headless machine" -ForegroundColor White
        Write-Host "    → Open PowerShell as Admin" -ForegroundColor White
        Write-Host "    → Run these 4 commands:" -ForegroundColor White
        Write-Host ""
        Write-Host '    Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0' -ForegroundColor Cyan
        Write-Host '    Start-Service sshd' -ForegroundColor Cyan
        Write-Host '    Set-Service -Name sshd -StartupType Automatic' -ForegroundColor Cyan
        Write-Host '    New-NetFirewallRule -Name "SSH" -DisplayName "SSH" -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22' -ForegroundColor Cyan
        Write-Host ""
        Write-Host '    → Then get the IP: (Get-NetIPAddress -AddressFamily IPv4).IPAddress' -ForegroundColor Cyan
        Write-Host '    → Re-run this script with: .\setup-headless.ps1 -IP <that-ip>' -ForegroundColor White
        exit 0
    }

    Write-Host ""
    Write-Host "  Found SSH-enabled machines:" -ForegroundColor Green
    for ($i = 0; $i -lt $found.Count; $i++) {
        # Try to get hostname via DNS
        $hostname = try { [System.Net.Dns]::GetHostEntry($found[$i]).HostName } catch { "unknown" }
        Write-Host "    [$($i+1)] $($found[$i])  ($hostname)" -ForegroundColor White
    }

    if ($found.Count -eq 1) {
        $IP = $found[0]
        Write-Ok "Auto-selected: $IP"
    } else {
        Write-Host ""
        $choice = Read-Host "  Select machine number (1-$($found.Count))"
        $IP = $found[[int]$choice - 1]
    }
}

if (-not $IP) {
    Write-Fail "No IP specified and discovery skipped. Use -IP parameter."
    exit 1
}

$target = "${User}@${IP}"
Write-Host "`n  Target: $target" -ForegroundColor White

# ═══════════════════════════════════════════════════════════════
# STAGE 2: CONNECT — Establish SSH and exchange keys
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "connect") {
    Write-Stage "CONNECT" "Establishing SSH connection to $target..."

    # Check if we have an SSH key
    $sshKeyPath = "$env:USERPROFILE\.ssh\id_ed25519"
    if (-not (Test-Path $sshKeyPath)) {
        Write-Host "  → Generating SSH key pair..." -ForegroundColor White
        ssh-keygen -t ed25519 -f $sshKeyPath -N '""' -C "primary-to-headless"
        Write-Ok "SSH key generated"
    } else {
        Write-Ok "SSH key exists: $sshKeyPath"
    }

    # Test basic connectivity
    Write-Host "  → Testing SSH connectivity..." -ForegroundColor White
    $testResult = ssh -o ConnectTimeout=5 -o BatchMode=yes -o StrictHostKeyChecking=no $target "echo CONNECTED" 2>&1

    if ($testResult -match "CONNECTED") {
        Write-Ok "SSH connection works (key-based auth)"
    } elseif ($testResult -match "Permission denied|password") {
        Write-Warn "SSH reachable but needs key exchange"
        Write-Host "  → Copying SSH key to headless machine..." -ForegroundColor White
        Write-Host "  → You'll be prompted for the headless machine's Windows password." -ForegroundColor Yellow

        # Windows doesn't have ssh-copy-id, so we do it manually
        $pubKey = Get-Content "$sshKeyPath.pub"
        Write-Host ""
        Write-Host "  Run this ON THE HEADLESS MACHINE (will be prompted for password):" -ForegroundColor Yellow
        ssh -o StrictHostKeyChecking=no $target "powershell -Command `"
            `$authKeys = `$env:USERPROFILE + '\.ssh\authorized_keys';
            `$sshDir = `$env:USERPROFILE + '\.ssh';
            if (-not (Test-Path `$sshDir)) { New-Item -ItemType Directory -Path `$sshDir -Force | Out-Null };
            Add-Content -Path `$authKeys -Value '$pubKey';
            Write-Host 'Key added successfully' -ForegroundColor Green
        `""

        # Verify
        $verifyResult = ssh -o ConnectTimeout=5 -o BatchMode=yes $target "echo CONNECTED" 2>&1
        if ($verifyResult -match "CONNECTED") {
            Write-Ok "Key-based SSH now working!"
        } else {
            Write-Warn "Key exchange may need manual setup — see message above"
            Write-Host "  You can also manually copy your public key:" -ForegroundColor White
            Write-Host "  $pubKey" -ForegroundColor Gray
            Write-Host "  → Paste into: ~\.ssh\authorized_keys on headless machine" -ForegroundColor White
        }
    } else {
        Write-Fail "Cannot reach $target via SSH"
        Write-Host "  Error: $testResult" -ForegroundColor Red
        Write-Host "  → Verify the headless machine is on and SSH is enabled" -ForegroundColor White
        exit 1
    }

    Save-HeadlessHost $User $IP
}

# ═══════════════════════════════════════════════════════════════
# STAGE 3: PUSH — Copy scripts and project to headless
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "push") {
    Write-Stage "PUSH" "Syncing project files to $target..."

    # Ensure remote directory exists
    ssh $target "powershell -Command `"New-Item -ItemType Directory -Path '$RemoteRepoPath\scripts' -Force | Out-Null`""

    # Push bootstrap script
    Write-Host "  → Copying bootstrap-headless.ps1..." -ForegroundColor White
    scp "$RepoPath\scripts\bootstrap-headless.ps1" "${target}:$RemoteRepoPath\scripts\bootstrap-headless.ps1"
    Write-Ok "Bootstrap script copied"

    # Push remote-dispatch script
    Write-Host "  → Copying remote-dispatch.ps1..." -ForegroundColor White
    scp "$RepoPath\scripts\remote-dispatch.ps1" "${target}:$RemoteRepoPath\scripts\remote-dispatch.ps1"
    Write-Ok "Remote dispatch script copied"

    # Push Ollama modelfile
    if (Test-Path "$RepoPath\scripts\Modelfile.knightrader") {
        Write-Host "  → Copying Ollama Modelfile..." -ForegroundColor White
        scp "$RepoPath\scripts\Modelfile.knightrader" "${target}:$RemoteRepoPath\scripts\Modelfile.knightrader"
        Write-Ok "Modelfile copied"
    }

    # Push .env files securely (if they exist locally)
    $envFiles = @(
        @{ Local = "$RepoPath\.env";                    Remote = "$RemoteRepoPath\.env" },
        @{ Local = "$RepoPath\apps\ops-console\.env.local"; Remote = "$RemoteRepoPath\apps\ops-console\.env.local" },
        @{ Local = "$RepoPath\services\trading-bot\.env"; Remote = "$RemoteRepoPath\services\trading-bot\.env" }
    )

    foreach ($env in $envFiles) {
        if (Test-Path $env.Local) {
            Write-Host "  → Copying $(Split-Path $env.Local -Leaf)..." -ForegroundColor White
            # Ensure remote directory exists
            $remoteDir = Split-Path $env.Remote -Parent
            ssh $target "powershell -Command `"New-Item -ItemType Directory -Path '$remoteDir' -Force | Out-Null`""
            scp $env.Local "${target}:$($env.Remote)"
            Write-Ok "$(Split-Path $env.Local -Leaf) copied (encrypted in transit via SSH)"
        } else {
            Write-Warn "$(Split-Path $env.Local -Leaf) not found locally — skipped"
        }
    }
}

# ═══════════════════════════════════════════════════════════════
# STAGE 4: BOOTSTRAP — Run OS-level setup on headless
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "bootstrap") {
    Write-Stage "BOOTSTRAP" "Running OS setup on $target (this takes a while)..."

    Write-Host "  The bootstrap script will install:" -ForegroundColor White
    Write-Host "    • Node.js, Git, VS Code, PowerShell 7" -ForegroundColor Gray
    Write-Host "    • Python, Rust, Solana CLI, Anchor" -ForegroundColor Gray
    Write-Host "    • 37 VS Code extensions" -ForegroundColor Gray
    Write-Host "    • Ollama, OpenSSH, fzf, ripgrep, bat, zoxide" -ForegroundColor Gray
    Write-Host ""

    # Check if we can run as admin remotely
    # The bootstrap script requires admin — run via scheduled task trick
    Write-Host "  → Running bootstrap as Administrator..." -ForegroundColor White
    Write-Host "  NOTE: You may be prompted for credentials on the remote machine." -ForegroundColor Yellow
    Write-Host ""

    ssh $target "powershell -Command `"
        `$script = '$RemoteRepoPath\scripts\bootstrap-headless.ps1';
        if (Test-Path `$script) {
            Write-Host 'Bootstrap script found — checking admin...' -ForegroundColor Green;
            `$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator);
            if (`$isAdmin) {
                & `$script
            } else {
                Write-Host 'Not running as admin — starting elevated process...' -ForegroundColor Yellow;
                Start-Process powershell -Verb RunAs -ArgumentList '-File', `$script -Wait
            }
        } else {
            Write-Host 'Bootstrap script not found at: ' + `$script -ForegroundColor Red;
            Write-Host 'Run the push stage first: .\setup-headless.ps1 -Stage push' -ForegroundColor Yellow;
        }
    `""

    Write-Ok "Bootstrap stage complete"

    # Now clone the repo via git (the bootstrap script may have done this already)
    Write-Host "  → Ensuring git repo is cloned..." -ForegroundColor White
    ssh $target "powershell -Command `"
        if (Test-Path '$RemoteRepoPath\.git') {
            cd '$RemoteRepoPath'; git pull origin main; pnpm install
            Write-Host 'Repo exists — pulled latest + pnpm install' -ForegroundColor Green
        } else {
            Write-Host 'Repo not found — check bootstrap output' -ForegroundColor Yellow
        }
    `""
}

# ═══════════════════════════════════════════════════════════════
# STAGE 5: OLLAMA — Download model + feed project context
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "ollama") {
    Write-Stage "OLLAMA" "Provisioning Ollama with model + project context..."

    # Check if Ollama is running
    $ollamaCheck = ssh $target "powershell -Command `"ollama list 2>&1`"" 2>&1
    if ($ollamaCheck -match "NAME" -or $ollamaCheck -match "llama") {
        Write-Ok "Ollama is running"
    } else {
        Write-Host "  → Starting Ollama service..." -ForegroundColor White
        ssh $target "powershell -Command `"Start-Process ollama -ArgumentList 'serve' -WindowStyle Hidden`""
        Start-Sleep -Seconds 3
    }

    # Pull the model — llama3.1:8b is the sweet spot for 32GB + no GPU
    Write-Host "  → Pulling llama3.1:8b model (~4.7 GB download)..." -ForegroundColor White
    Write-Host "    This runs in background — may take 10-30 min on first pull" -ForegroundColor Gray
    ssh $target "powershell -Command `"
        `$running = ollama list 2>&1 | Select-String 'llama3.1:8b';
        if (`$running) {
            Write-Host 'Model llama3.1:8b already downloaded' -ForegroundColor Green
        } else {
            Write-Host 'Starting model download...' -ForegroundColor Yellow;
            Start-Job -ScriptBlock { ollama pull llama3.1:8b } | Out-Null;
            Write-Host 'Download started in background — check with: ollama list' -ForegroundColor Green
        }
    `""

    # Create the KnighTrader-specialized Modelfile on the headless machine
    Write-Host "  → Creating KnighTrader Modelfile with project context..." -ForegroundColor White
    ssh $target "powershell -Command `"
        `$modelfile = @'
FROM llama3.1:8b

SYSTEM You are a Solana trading agent assistant embedded in the KnighTrader stack.

ARCHITECTURE:
- Monorepo: apps/ops-console (Next.js 15), services/trading-bot (TypeScript), packages/shared-types
- Database: Supabase (PostgreSQL + pgvector)  
- Blockchain: Solana via Helius RPC (devnet and mainnet)
- DEX: Jupiter Aggregator for all swaps (Free plan 1 RPS + keyless 0.5 RPS)
- Execution: Helius Sender for priority transaction landing
- AI: Groq (real-time), GitHub Models (fallback), Ollama/you (background tasks)

KEY RULES:
- Hot path is DETERMINISTIC — no AI in the trading execution loop
- AI can summarize, review, propose, explain — NEVER auto-trade without operator approval
- All swaps route through Jupiter APIs for tracking and analytics
- Sequential rule firing — each rule waits for tx confirmation before next fires
- Wallet signing isolated from UI code
- Every config change must be replay-tested before deployment

YOUR ROLE ON THIS MACHINE:
- Background analysis: rule summaries, alert formatting, strategy review
- Code review assistance when queried from VS Code Copilot
- Memory warmup and context loading for project knowledge
- NOT real-time chat (that's Groq on the primary machine)

WALLET ARCHITECTURE:
- Trading wallet: server-side keypair, signs autonomously
- Funding wallet: personal wallet, read-only monitoring  
- Cold wallet: treasury for profit sweeps

RATE LIMITS:
- Jupiter keyed: 1 RPS (priority for trade execution)
- Jupiter keyless: 0.5 RPS (background price polling)
- Helius Developer: 50 RPS
- Groq: 30 RPM

TECH STACK: TypeScript, Next.js 15.3.3, React 19, pnpm workspaces, Supabase, Solana web3.js, @solana/spl-token, Helius SDK, Jupiter v6 API
'@
        Set-Content -Path '$RemoteRepoPath\scripts\Modelfile.knightrader' -Value `$modelfile -Encoding UTF8;
        Write-Host 'Modelfile written' -ForegroundColor Green
    `""

    # Build the custom model
    Write-Host "  → Building knightrader model from Modelfile..." -ForegroundColor White
    ssh $target "powershell -Command `"
        cd '$RemoteRepoPath\scripts';
        `$baseReady = ollama list 2>&1 | Select-String 'llama3.1:8b';
        if (`$baseReady) {
            ollama create knightrader -f Modelfile.knightrader;
            Write-Host 'Custom model knightrader created' -ForegroundColor Green;
            ollama list
        } else {
            Write-Host 'Base model still downloading — run this stage again after download completes' -ForegroundColor Yellow;
            Write-Host 'Check progress: ollama list' -ForegroundColor Gray
        }
    `""

    # Set Ollama to listen on LAN
    Write-Host "  → Configuring Ollama for LAN access..." -ForegroundColor White
    ssh $target "powershell -Command `"
        [System.Environment]::SetEnvironmentVariable('OLLAMA_HOST', '0.0.0.0:11434', 'Machine');
        `$rule = Get-NetFirewallRule -Name 'Ollama-TCP' -ErrorAction SilentlyContinue;
        if (-not `$rule) {
            New-NetFirewallRule -Name 'Ollama-TCP' -DisplayName 'Ollama LLM Server' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 11434;
        }
        Write-Host 'Ollama LAN access configured on port 11434' -ForegroundColor Green
    `""

    Write-Ok "Ollama provisioning complete"
    Write-Host ""
    Write-Host "  To use from primary machine, add to .env.local:" -ForegroundColor Yellow
    Write-Host "    OLLAMA_BASE_URL=http://${IP}:11434" -ForegroundColor Cyan
    Write-Host "    OLLAMA_MODEL=knightrader" -ForegroundColor Cyan
}

# ═══════════════════════════════════════════════════════════════
# STAGE 6: VERIFY — Final health check
# ═══════════════════════════════════════════════════════════════
if ($Stage -contains "verify") {
    Write-Stage "VERIFY" "Running final health check on $target..."

    $checks = @(
        @{ Name = "Node.js";     Cmd = "node --version" },
        @{ Name = "pnpm";        Cmd = "pnpm --version" },
        @{ Name = "Git";         Cmd = "git --version" },
        @{ Name = "Rust";        Cmd = "rustc --version 2>&1" },
        @{ Name = "Ollama";      Cmd = "ollama --version 2>&1" },
        @{ Name = "SSH Server";  Cmd = "(Get-Service sshd).Status" },
        @{ Name = "Repo exists"; Cmd = "if (Test-Path '$RemoteRepoPath\.git') { 'YES' } else { 'NO' }" },
        @{ Name = "node_modules";Cmd = "if (Test-Path '$RemoteRepoPath\node_modules') { 'YES' } else { 'NO' }" }
    )

    foreach ($check in $checks) {
        $result = ssh $target "powershell -NoProfile -Command `"$($check.Cmd)`"" 2>&1
        $resultStr = ($result | Out-String).Trim()
        if ($resultStr -and $resultStr -notmatch "not recognized|error|NO") {
            Write-Ok "$($check.Name): $resultStr"
        } else {
            Write-Warn "$($check.Name): $resultStr"
        }
    }

    # Test Ollama LAN access from here
    Write-Host ""
    Write-Host "  → Testing Ollama LAN access from this machine..." -ForegroundColor White
    try {
        $ollamaTest = Invoke-RestMethod -Uri "http://${IP}:11434/api/tags" -TimeoutSec 5 -ErrorAction Stop
        $models = ($ollamaTest.models | ForEach-Object { $_.name }) -join ", "
        Write-Ok "Ollama LAN reachable — models: $models"
    } catch {
        Write-Warn "Ollama not reachable on LAN (may still be starting up)"
        Write-Host "    Try: curl http://${IP}:11434/api/tags" -ForegroundColor Gray
    }

    # Test VS Code Remote-SSH readiness
    Write-Host ""
    Write-Host "  → VS Code Remote-SSH ready:" -ForegroundColor White
    Write-Host "    Ctrl+Shift+P → 'Remote-SSH: Connect to Host'" -ForegroundColor Cyan
    Write-Host "    Enter: $target" -ForegroundColor Cyan
    Write-Host ""

    Write-Host "═══════════════════════════════════════════════" -ForegroundColor Green
    Write-Host "  SETUP COMPLETE" -ForegroundColor Green
    Write-Host "═══════════════════════════════════════════════" -ForegroundColor Green
    Write-Host ""
    Write-Host "  Quick reference:" -ForegroundColor White
    Write-Host "    SSH:              ssh $target" -ForegroundColor Gray
    Write-Host "    VS Code:          Ctrl+Shift+P → Remote-SSH → $target" -ForegroundColor Gray
    Write-Host "    Dispatch:         .\scripts\remote-dispatch.ps1 -Action status" -ForegroundColor Gray
    Write-Host "    Ollama (local):   OLLAMA_BASE_URL=http://${IP}:11434" -ForegroundColor Gray
    Write-Host "    Model:            OLLAMA_MODEL=knightrader" -ForegroundColor Gray
    Write-Host ""

    Save-HeadlessHost $User $IP
}
