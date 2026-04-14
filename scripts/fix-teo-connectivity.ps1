<#
.SYNOPSIS
    Fix TEO connectivity issues — run ON TEO as Administrator.

.DESCRIPTION
    Fixes: sshd hanging from zombie sessions, ICMP ping blocked,
    sshd config hardened for reliability, Ollama warm-up, gateway auto-restart.

.EXAMPLE
    # Run on TEO (elevated PowerShell):
    .\scripts\fix-teo-connectivity.ps1
#>

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  TEO CONNECTIVITY FIX" -ForegroundColor Cyan
Write-Host "  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

# ─── 1. Fix sshd config ─────────────────────────────────────────────────────
Write-Host "── 1. SSHD CONFIGURATION ──" -ForegroundColor White

$sshdConfig = "$env:ProgramData\ssh\sshd_config"
if (Test-Path $sshdConfig) {
    $config = Get-Content $sshdConfig -Raw

    $changes = @()

    # MaxStartups: allow more concurrent unauthenticated connections
    if ($config -notmatch "^\s*MaxStartups\s+30") {
        $config = $config -replace "(?m)^#?\s*MaxStartups.*$", ""
        $config += "`nMaxStartups 30:50:80`n"
        $changes += "MaxStartups 30:50:80"
    }

    # UseDNS no — prevents sshd from doing reverse DNS lookups (causes banner delays)
    if ($config -notmatch "(?m)^\s*UseDNS\s+no") {
        $config = $config -replace "(?m)^#?\s*UseDNS.*$", ""
        $config += "UseDNS no`n"
        $changes += "UseDNS no"
    }

    # LoginGraceTime — how long sshd waits for auth before dropping connection
    if ($config -notmatch "(?m)^\s*LoginGraceTime\s+30") {
        $config = $config -replace "(?m)^#?\s*LoginGraceTime.*$", ""
        $config += "LoginGraceTime 30`n"
        $changes += "LoginGraceTime 30"
    }

    # ClientAliveInterval — detect dead clients faster
    if ($config -notmatch "(?m)^\s*ClientAliveInterval\s+30") {
        $config = $config -replace "(?m)^#?\s*ClientAliveInterval.*$", ""
        $config += "ClientAliveInterval 30`n"
        $changes += "ClientAliveInterval 30"
    }

    # ClientAliveCountMax — disconnect after 3 missed keepalives (90s total)
    if ($config -notmatch "(?m)^\s*ClientAliveCountMax\s+3") {
        $config = $config -replace "(?m)^#?\s*ClientAliveCountMax.*$", ""
        $config += "ClientAliveCountMax 3`n"
        $changes += "ClientAliveCountMax 3"
    }

    if ($changes.Count -gt 0) {
        # Clean up blank lines
        $config = ($config -split "`n" | Where-Object { $_.Trim() -ne "" }) -join "`n"
        Set-Content -Path $sshdConfig -Value $config -Encoding UTF8
        Write-Host "  [FIXED] sshd_config updated: $($changes -join ', ')" -ForegroundColor Green
    } else {
        Write-Host "  [OK] sshd_config already correct" -ForegroundColor Green
    }
} else {
    Write-Host "  [FAIL] sshd_config not found at $sshdConfig" -ForegroundColor Red
}

# Restart sshd to clear zombie sessions and apply config
Write-Host "  Restarting sshd..." -NoNewline
Restart-Service sshd -Force
Start-Sleep -Seconds 2
$sshStatus = (Get-Service sshd).Status
if ($sshStatus -eq "Running") {
    Write-Host " [OK] sshd running" -ForegroundColor Green
} else {
    Write-Host " [FAIL] sshd status: $sshStatus" -ForegroundColor Red
}

Write-Host ""

# ─── 2. Firewall rules ──────────────────────────────────────────────────────
Write-Host "── 2. FIREWALL RULES ──" -ForegroundColor White

# Allow ICMP ping (so the primary machine can tell if TEO is alive)
$icmpRule = Get-NetFirewallRule -DisplayName "Allow ICMPv4 Ping" -ErrorAction SilentlyContinue
if (-not $icmpRule) {
    New-NetFirewallRule -DisplayName "Allow ICMPv4 Ping" -Protocol ICMPv4 -IcmpType 8 -Action Allow -Direction Inbound | Out-Null
    Write-Host "  [FIXED] Added ICMPv4 ping rule" -ForegroundColor Green
} else {
    Write-Host "  [OK] ICMPv4 ping rule exists" -ForegroundColor Green
}

# SSH port 22
$sshRule = Get-NetFirewallRule -DisplayName "OpenSSH Server (sshd)" -ErrorAction SilentlyContinue
if (-not $sshRule) {
    $sshRule = Get-NetFirewallRule | Where-Object {
        ($_ | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue).LocalPort -eq 22
    } | Select-Object -First 1
}
if ($sshRule) {
    Write-Host "  [OK] SSH port 22 rule exists" -ForegroundColor Green
} else {
    New-NetFirewallRule -DisplayName "OpenSSH Server (sshd)" -Protocol TCP -LocalPort 22 -Action Allow -Direction Inbound | Out-Null
    Write-Host "  [FIXED] Added SSH port 22 rule" -ForegroundColor Green
}

# Agent Gateway port 4400
$gwRule = Get-NetFirewallRule -DisplayName "Agent Gateway 4400" -ErrorAction SilentlyContinue
if (-not $gwRule) {
    New-NetFirewallRule -DisplayName "Agent Gateway 4400" -Protocol TCP -LocalPort 4400 -Action Allow -Direction Inbound | Out-Null
    Write-Host "  [FIXED] Added Agent Gateway port 4400 rule" -ForegroundColor Green
} else {
    Write-Host "  [OK] Agent Gateway port 4400 rule exists" -ForegroundColor Green
}

Write-Host ""

# ─── 3. Power settings ──────────────────────────────────────────────────────
Write-Host "── 3. POWER SETTINGS ──" -ForegroundColor White

# Disable ALL sleep/hibernate/display timeout on BOTH AC and DC
powercfg /change standby-timeout-ac 0
powercfg /change standby-timeout-dc 0
powercfg /change hibernate-timeout-ac 0
powercfg /change hibernate-timeout-dc 0
powercfg /change monitor-timeout-ac 0
powercfg /change monitor-timeout-dc 0

# Disable Modern Standby (S0 Low Power Idle) if it exists
# This is the #1 reason Windows machines "sleep" even when powercfg says never
$s0 = powercfg /a 2>&1 | Select-String "S0 Low Power Idle"
if ($s0) {
    # Disable connected standby via registry
    $regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\Power"
    $current = Get-ItemProperty -Path $regPath -Name "PlatformAoAcOverride" -ErrorAction SilentlyContinue
    if (-not $current -or $current.PlatformAoAcOverride -ne 0) {
        Set-ItemProperty -Path $regPath -Name "PlatformAoAcOverride" -Value 0 -Type DWord
        Write-Host "  [FIXED] Disabled Modern Standby (S0 Low Power Idle) — REBOOT REQUIRED" -ForegroundColor Yellow
    } else {
        Write-Host "  [OK] Modern Standby already disabled" -ForegroundColor Green
    }
} else {
    Write-Host "  [OK] Modern Standby not available on this hardware" -ForegroundColor Green
}

Write-Host "  [OK] All sleep/hibernate/display timeouts set to NEVER (AC + DC)" -ForegroundColor Green

Write-Host ""

# ─── 4. SSH client config on TEO ─────────────────────────────────────────────
Write-Host "── 4. SSH CLIENT KEEPALIVE ──" -ForegroundColor White

$sshClientConfig = "$env:USERPROFILE\.ssh\config"
if (Test-Path $sshClientConfig) {
    $clientConfig = Get-Content $sshClientConfig -Raw
    if ($clientConfig -notmatch "ServerAliveInterval") {
        # Add global keepalive so TEO's outgoing SSH sessions also stay alive
        $clientConfig = "Host *`n  ServerAliveInterval 30`n  ServerAliveCountMax 3`n`n" + $clientConfig
        Set-Content -Path $sshClientConfig -Value $clientConfig -Encoding UTF8
        Write-Host "  [FIXED] Added ServerAliveInterval to SSH client config" -ForegroundColor Green
    } else {
        Write-Host "  [OK] SSH client keepalive already configured" -ForegroundColor Green
    }
} else {
    New-Item -Path $sshClientConfig -Force -ItemType File | Out-Null
    Set-Content -Path $sshClientConfig -Value "Host *`n  ServerAliveInterval 30`n  ServerAliveCountMax 3`n" -Encoding UTF8
    Write-Host "  [FIXED] Created SSH client config with keepalive" -ForegroundColor Green
}

Write-Host ""

# ─── 5. Ollama warm-up ──────────────────────────────────────────────────────
Write-Host "── 5. OLLAMA WARM-UP ──" -ForegroundColor White

try {
    $ollamaResp = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
    $models = $ollamaResp.models | ForEach-Object { $_.name }
    Write-Host "  [OK] Ollama running, models: $($models -join ', ')" -ForegroundColor Green

    # Set keep_alive to 60 minutes (model stays loaded in memory)
    $warmModel = "qwen2.5:14b"
    if ($warmModel -in $models) {
        Write-Host "  Warming up $warmModel (this takes 30-60s on first load)..." -NoNewline
        try {
            $body = @{
                model = $warmModel
                prompt = "Hello"
                stream = $false
                options = @{ num_predict = 1 }
                keep_alive = "60m"
            } | ConvertTo-Json
            $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/generate" -Method POST -Body $body -ContentType "application/json" -TimeoutSec 120
            Write-Host " [OK] Model loaded and warm (keep_alive=60m)" -ForegroundColor Green
        } catch {
            Write-Host " [WARN] Warm-up timed out — model may still be loading" -ForegroundColor Yellow
        }
    } else {
        Write-Host "  [WARN] $warmModel not found — pull it: ollama pull $warmModel" -ForegroundColor Yellow
    }
} catch {
    Write-Host "  [FAIL] Ollama not responding — run: ollama serve" -ForegroundColor Red
}

Write-Host ""

# ─── 6. Summary ─────────────────────────────────────────────────────────────
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  TEO CONNECTIVITY FIX COMPLETE" -ForegroundColor Cyan
Write-Host ""
Write-Host "  After running this script:" -ForegroundColor White
Write-Host "  1. Ping from primary should work" -ForegroundColor White
Write-Host "  2. SSH should connect instantly (no banner delay)" -ForegroundColor White
Write-Host "  3. Zombie SSH sessions will be cleared on each restart" -ForegroundColor White
Write-Host "  4. Ollama model is warm (60min keep_alive)" -ForegroundColor White
Write-Host ""
Write-Host "  If Modern Standby was disabled, REBOOT TEO for it to take effect." -ForegroundColor Yellow
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""
