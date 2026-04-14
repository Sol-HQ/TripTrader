#Requires -RunAsAdministrator
<#
.SYNOPSIS
    KnighTrader Headless Machine Bootstrap — Full OS + Dev Environment Setup
.DESCRIPTION
    Installs ALL system-level dependencies, VS Code extensions, background services,
    and configures the machine for Solana trading agent development.
    Run as Administrator in PowerShell 5.1+.
.NOTES
    Target: Windows 10/11 x64 (Ryzen headless box)
    Run: Right-click PowerShell → Run as Administrator → .\bootstrap-headless.ps1
#>

$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"  # Speed up Invoke-WebRequest

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "  KnighTrader Headless Bootstrap v1.0" -ForegroundColor Cyan
Write-Host "========================================`n" -ForegroundColor Cyan

# ─────────────────────────────────────────────────────────────────
# PHASE 1: Windows Features & System Tools
# ─────────────────────────────────────────────────────────────────
Write-Host "[1/8] System tools & Windows features..." -ForegroundColor Yellow

# Enable OpenSSH Server (for Remote-SSH from primary machine)
Write-Host "  → Enabling OpenSSH Server..."
$sshCapability = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*'
if ($sshCapability.State -ne 'Installed') {
    Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
    Start-Service sshd
    Set-Service -Name sshd -StartupType Automatic
    # Allow SSH through firewall
    if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' `
            -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22
    }
    Write-Host "  ✓ OpenSSH Server installed and started" -ForegroundColor Green
} else {
    Start-Service sshd -ErrorAction SilentlyContinue
    Set-Service -Name sshd -StartupType Automatic
    Write-Host "  ✓ OpenSSH Server already installed" -ForegroundColor Green
}

# Enable Developer Mode (needed for symlinks without admin)
$devModeKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock"
if (-not (Test-Path $devModeKey)) { New-Item -Path $devModeKey -Force | Out-Null }
Set-ItemProperty -Path $devModeKey -Name AllowDevelopmentWithoutDevLicense -Value 1
Write-Host "  ✓ Developer Mode enabled" -ForegroundColor Green

# Set execution policy for scripts
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser -Force
Write-Host "  ✓ Execution policy set to RemoteSigned" -ForegroundColor Green

# ─────────────────────────────────────────────────────────────────
# PHASE 2: Package Manager (winget)
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[2/8] Installing core programs via winget..." -ForegroundColor Yellow

# Check winget is available
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host "  ✗ winget not found. Install App Installer from Microsoft Store first." -ForegroundColor Red
    Write-Host "    https://apps.microsoft.com/detail/9NBLGGH4NNS1" -ForegroundColor Red
    exit 1
}

$wingetApps = @(
    @{ Id = "OpenJS.NodeJS.LTS";                  Name = "Node.js 20 LTS" },
    @{ Id = "Git.Git";                            Name = "Git" },
    @{ Id = "Microsoft.VisualStudioCode.Insiders"; Name = "VS Code Insiders" },
    @{ Id = "Microsoft.PowerShell";               Name = "PowerShell 7" },
    @{ Id = "Ollama.Ollama";                      Name = "Ollama (local LLM)" },
    @{ Id = "Python.Python.3.13";                 Name = "Python 3.13" },
    @{ Id = "Microsoft.WindowsTerminal";          Name = "Windows Terminal" },
    @{ Id = "junegunn.fzf";                       Name = "fzf (fuzzy finder)" },
    @{ Id = "sharkdp.bat";                        Name = "bat (cat replacement)" },
    @{ Id = "BurntSushi.ripgrep.MSVC";            Name = "ripgrep (fast search)" },
    @{ Id = "ajeetdsouza.zoxide";                 Name = "zoxide (smart cd)" }
)

foreach ($app in $wingetApps) {
    $installed = winget list --id $app.Id --accept-source-agreements 2>$null | Select-String $app.Id
    if ($installed) {
        Write-Host "  ✓ $($app.Name) already installed" -ForegroundColor Green
    } else {
        Write-Host "  → Installing $($app.Name)..."
        winget install --id $app.Id --accept-package-agreements --accept-source-agreements --silent
        if ($LASTEXITCODE -eq 0) {
            Write-Host "  ✓ $($app.Name) installed" -ForegroundColor Green
        } else {
            Write-Host "  ⚠ $($app.Name) may need manual install" -ForegroundColor Yellow
        }
    }
}

# Refresh PATH after winget installs
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

# ─────────────────────────────────────────────────────────────────
# PHASE 3: Node.js Ecosystem
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[3/8] Node.js ecosystem setup..." -ForegroundColor Yellow

# Enable corepack for pnpm
Write-Host "  → Enabling corepack..."
corepack enable 2>$null
corepack install -g pnpm@10 2>$null
Write-Host "  ✓ pnpm 10 enabled via corepack" -ForegroundColor Green

# Global npm tools
$globalNpmTools = @(
    @{ Pkg = "tsx";       Desc = "TypeScript executor" },
    @{ Pkg = "turbo";     Desc = "Turborepo build system" },
    @{ Pkg = "vercel";    Desc = "Vercel CLI" },
    @{ Pkg = "supabase";  Desc = "Supabase CLI" }
)

foreach ($tool in $globalNpmTools) {
    $exists = pnpm list -g $tool.Pkg 2>$null | Select-String $tool.Pkg
    if ($exists) {
        Write-Host "  ✓ $($tool.Desc) already installed globally" -ForegroundColor Green
    } else {
        Write-Host "  → Installing $($tool.Desc) globally..."
        pnpm add -g $tool.Pkg 2>$null
        Write-Host "  ✓ $($tool.Desc) installed" -ForegroundColor Green
    }
}

# ─────────────────────────────────────────────────────────────────
# PHASE 4: Rust & Solana CLI
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[4/8] Rust & Solana toolchain..." -ForegroundColor Yellow

# Rust (needed for Solana CLI and Anchor)
if (-not (Get-Command rustc -ErrorAction SilentlyContinue)) {
    Write-Host "  → Installing Rust via rustup..."
    Invoke-WebRequest -Uri "https://win.rustup.rs/x86_64" -OutFile "$env:TEMP\rustup-init.exe"
    & "$env:TEMP\rustup-init.exe" -y --default-toolchain stable
    $env:Path += ";$env:USERPROFILE\.cargo\bin"
    Write-Host "  ✓ Rust installed" -ForegroundColor Green
} else {
    Write-Host "  ✓ Rust already installed ($(rustc --version))" -ForegroundColor Green
}

# Solana CLI via Agave installer
if (-not (Get-Command solana -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command agave-install -ErrorAction SilentlyContinue)) {
        Write-Host "  → Installing Agave (Solana CLI)..."
        # The modern Solana CLI installer
        Invoke-WebRequest -Uri "https://release.anza.xyz/stable/solana-install-init-x86_64-pc-windows-msvc.exe" `
            -OutFile "$env:TEMP\solana-install-init.exe"
        & "$env:TEMP\solana-install-init.exe" stable
        Write-Host "  ✓ Solana CLI installed" -ForegroundColor Green
    }
} else {
    Write-Host "  ✓ Solana CLI already installed" -ForegroundColor Green
}

# Anchor CLI (Solana framework)
if (-not (Get-Command anchor -ErrorAction SilentlyContinue)) {
    Write-Host "  → Installing Anchor CLI..."
    cargo install --git https://github.com/coral-xyz/anchor avm --force 2>$null
    if (Get-Command avm -ErrorAction SilentlyContinue) {
        avm install latest
        avm use latest
        Write-Host "  ✓ Anchor CLI installed" -ForegroundColor Green
    } else {
        Write-Host "  ⚠ Anchor install needs manual setup" -ForegroundColor Yellow
    }
} else {
    Write-Host "  ✓ Anchor CLI already installed" -ForegroundColor Green
}

# ─────────────────────────────────────────────────────────────────
# PHASE 5: VS Code Extensions
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[5/8] VS Code extensions..." -ForegroundColor Yellow

# Detect VS Code command (Insiders or stable)
$codeCmd = if (Get-Command code-insiders -ErrorAction SilentlyContinue) { "code-insiders" }
           elseif (Get-Command code -ErrorAction SilentlyContinue) { "code" }
           else { $null }

if (-not $codeCmd) {
    Write-Host "  ⚠ VS Code not found in PATH — extensions skipped" -ForegroundColor Yellow
} else {
    $extensions = @(
        # ── Core Copilot ──
        "github.copilot-chat",
        "github.vscode-pull-request-github",
        "github.vscode-github-actions",

        # ── Languages & Frameworks ──
        "ms-vscode.vscode-typescript-next",
        "dbaeumer.vscode-eslint",
        "esbenp.prettier-vscode",
        "rust-lang.rust-analyzer",
        "ms-python.python",
        "ms-vscode.powershell",
        "tamasfe.even-better-toml",
        "redhat.vscode-yaml",

        # ── Solana / Web3 ──
        "ackeeblockchain.solana",
        "solana-developers.solana-vs-code-extension-pack",
        "ayushh.vscode-anchor",

        # ── Database ──
        "supabase.vscode-supabase-extension",
        "supabase.postgrestools",

        # ── Remote Development ──
        "ms-vscode-remote.remote-ssh",
        "ms-vscode-remote.remote-ssh-edit",
        "ms-vscode.remote-explorer",
        "ms-vscode.remote-server",

        # ── Docker ──
        "ms-azuretools.vscode-docker",

        # ── Productivity ──
        "eamodio.gitlens",
        "aaron-bond.better-comments",
        "usernamehw.errorlens",
        "mikestead.dotenv",
        "christian-kohler.path-intellisense",
        "christian-kohler.npm-intellisense",
        "fill-labs.dependi",
        "yzhang.markdown-all-in-one",
        "streetsidesoftware.code-spell-checker",
        "wallabyjs.console-ninja",

        # ── Security ──
        "snyk-security.snyk-vulnerability-scanner",

        # ── AI ──
        "ms-windows-ai-studio.windows-ai-studio",
        "ms-vscode.vscode-speech",
        "ms-vscode.vscode-websearchforcopilot"
    )

    foreach ($ext in $extensions) {
        Write-Host "  → $ext"
        & $codeCmd --install-extension $ext --force 2>$null | Out-Null
    }
    Write-Host "  ✓ All extensions installed ($($extensions.Count) total)" -ForegroundColor Green
}

# ─────────────────────────────────────────────────────────────────
# PHASE 6: Git & SSH config
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[6/8] Git & SSH configuration..." -ForegroundColor Yellow

# Generate SSH key if none exists
$sshKeyPath = "$env:USERPROFILE\.ssh\id_ed25519"
if (-not (Test-Path $sshKeyPath)) {
    Write-Host "  → Generating SSH key..."
    ssh-keygen -t ed25519 -f $sshKeyPath -N '""' -C "knightrader-headless"
    Write-Host "  ✓ SSH key generated at $sshKeyPath" -ForegroundColor Green
    Write-Host ""
    Write-Host "  ┌─────────────────────────────────────────────────┐" -ForegroundColor Cyan
    Write-Host "  │ ADD THIS PUBLIC KEY TO GITHUB:                  │" -ForegroundColor Cyan
    Write-Host "  │ https://github.com/settings/ssh/new             │" -ForegroundColor Cyan
    Write-Host "  └─────────────────────────────────────────────────┘" -ForegroundColor Cyan
    Write-Host ""
    Get-Content "$sshKeyPath.pub"
    Write-Host ""
} else {
    Write-Host "  ✓ SSH key already exists" -ForegroundColor Green
}

# Git config (only set if not already configured)
$gitUser = git config --global user.name 2>$null
if (-not $gitUser) {
    Write-Host "  ⚠ Git user.name not set — run:" -ForegroundColor Yellow
    Write-Host '    git config --global user.name "Your Name"'
    Write-Host '    git config --global user.email "your@email.com"'
} else {
    Write-Host "  ✓ Git configured as: $gitUser" -ForegroundColor Green
}

# Recommended git settings
git config --global core.autocrlf true
git config --global init.defaultBranch main
git config --global pull.rebase false
git config --global push.autoSetupRemote true
Write-Host "  ✓ Git defaults configured (autocrlf, defaultBranch=main)" -ForegroundColor Green

# ─────────────────────────────────────────────────────────────────
# PHASE 7: Background Services
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[7/8] Background services..." -ForegroundColor Yellow

# Ollama — pull model and configure as service
if (Get-Command ollama -ErrorAction SilentlyContinue) {
    Write-Host "  → Pulling Ollama model (llama3.1:8b)..."
    Write-Host "    This will run in background — ~4.7GB download"
    Start-Job -ScriptBlock { ollama pull llama3.1:8b } | Out-Null
    Write-Host "  ✓ Ollama pull started in background" -ForegroundColor Green

    # Set Ollama to listen on all interfaces (for LAN access from primary machine)
    [System.Environment]::SetEnvironmentVariable("OLLAMA_HOST", "0.0.0.0:11434", "Machine")
    Write-Host "  ✓ OLLAMA_HOST set to 0.0.0.0:11434 (LAN accessible)" -ForegroundColor Green

    # Firewall rule for Ollama
    if (-not (Get-NetFirewallRule -Name 'Ollama-TCP' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name 'Ollama-TCP' -DisplayName 'Ollama LLM Server' `
            -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 11434
        Write-Host "  ✓ Firewall rule added for Ollama (port 11434)" -ForegroundColor Green
    }
} else {
    Write-Host "  ⚠ Ollama not found — install manually or re-run" -ForegroundColor Yellow
}

# SSH agent service
Set-Service -Name ssh-agent -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service ssh-agent -ErrorAction SilentlyContinue
if (Test-Path $sshKeyPath) {
    ssh-add $sshKeyPath 2>$null
}
Write-Host "  ✓ SSH agent started (auto-start on boot)" -ForegroundColor Green

# ─────────────────────────────────────────────────────────────────
# PHASE 8: Project Clone & Workspace Setup
# ─────────────────────────────────────────────────────────────────
Write-Host "`n[8/8] Project workspace..." -ForegroundColor Yellow

$workspaceRoot = "F:\SOLANA2026\TRADINGASSIST"
$repoDir = "$workspaceRoot\Asolana-trading-agent-stack\solana-trading-agent-stack"

if (-not (Test-Path $workspaceRoot)) {
    New-Item -ItemType Directory -Path $workspaceRoot -Force | Out-Null
    Write-Host "  ✓ Created $workspaceRoot" -ForegroundColor Green
}

if (-not (Test-Path $repoDir)) {
    Write-Host "  → Cloning repository..."
    git clone git@github.com:Sol-HQ/solana-trading-agent-stack.git "$workspaceRoot\Asolana-trading-agent-stack\solana-trading-agent-stack"
    if ($LASTEXITCODE -eq 0) {
        Write-Host "  ✓ Repository cloned" -ForegroundColor Green
    } else {
        Write-Host "  ⚠ Clone failed — add SSH key to GitHub first" -ForegroundColor Yellow
    }
} else {
    Write-Host "  ✓ Repository already exists — pulling latest..."
    Push-Location $repoDir
    git pull origin main
    Pop-Location
}

# Install project dependencies
if (Test-Path $repoDir) {
    Write-Host "  → Installing project dependencies..."
    Push-Location $repoDir
    pnpm install
    Pop-Location
    Write-Host "  ✓ pnpm install complete" -ForegroundColor Green
}

# ─────────────────────────────────────────────────────────────────
# SUMMARY
# ─────────────────────────────────────────────────────────────────
Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "  Bootstrap Complete!" -ForegroundColor Cyan
Write-Host "========================================`n" -ForegroundColor Cyan

Write-Host "NEXT STEPS:" -ForegroundColor Yellow
Write-Host "  1. Add SSH public key to GitHub: https://github.com/settings/ssh/new"
Write-Host "  2. Copy .env files from primary machine (encrypted transfer)"
Write-Host "  3. Get this machine's IP: Get-NetIPAddress -AddressFamily IPv4"
Write-Host "  4. From primary machine, connect via VS Code Remote-SSH:"
Write-Host "     → Ctrl+Shift+P → 'Remote-SSH: Connect to Host'"
Write-Host "     → Enter: user@<headless-ip>"
Write-Host "  5. Ollama model is downloading in background — check with: ollama list"
Write-Host "  6. Start dev server: cd $repoDir\apps\ops-console; pnpm exec next dev"
Write-Host ""

# Print IP addresses for Remote-SSH setup
Write-Host "This machine's IP addresses:" -ForegroundColor Cyan
Get-NetIPAddress -AddressFamily IPv4 | 
    Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } | 
    ForEach-Object { Write-Host "  → $($_.IPAddress) ($($_.InterfaceAlias))" -ForegroundColor White }

Write-Host ""
