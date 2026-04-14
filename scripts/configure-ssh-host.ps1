<#
.SYNOPSIS
    Adds the headless machine to your VS Code SSH config for one-click Remote-SSH.
.DESCRIPTION
    Run this ONCE on your primary machine after establishing SSH connectivity.
    It creates/updates ~/.ssh/config with the headless machine entry so you can
    use Ctrl+Shift+P → Remote-SSH: Connect to Host → "knightrader-headless".
.EXAMPLE
    .\configure-ssh-host.ps1 -IP 192.168.1.100
    .\configure-ssh-host.ps1 -IP 192.168.1.100 -User chris -Hostname ryzen-box
#>

param(
    [Parameter(Mandatory)]
    [string]$IP,
    [string]$User = $env:USERNAME,
    [string]$Hostname = "knightrader-headless"
)

$sshConfigPath = "$env:USERPROFILE\.ssh\config"
$sshDir = "$env:USERPROFILE\.ssh"

# Ensure .ssh directory exists
if (-not (Test-Path $sshDir)) {
    New-Item -ItemType Directory -Path $sshDir -Force | Out-Null
}

$entry = @"

# KnighTrader Headless Ryzen Box
Host $Hostname
    HostName $IP
    User $User
    IdentityFile ~/.ssh/id_ed25519
    ForwardAgent yes
    ServerAliveInterval 60
    ServerAliveCountMax 3
"@

# Check if entry already exists
if (Test-Path $sshConfigPath) {
    $existing = Get-Content $sshConfigPath -Raw
    if ($existing -match [regex]::Escape("Host $Hostname")) {
        # Update existing entry
        $pattern = "(?ms)# KnighTrader Headless.*?Host $Hostname.*?(?=\r?\n# |\r?\nHost |\z)"
        $updated = $existing -replace $pattern, $entry.TrimStart()
        Set-Content -Path $sshConfigPath -Value $updated -NoNewline
        Write-Host "✓ Updated existing SSH config entry for '$Hostname'" -ForegroundColor Green
    } else {
        Add-Content -Path $sshConfigPath -Value $entry
        Write-Host "✓ Added SSH config entry for '$Hostname'" -ForegroundColor Green
    }
} else {
    Set-Content -Path $sshConfigPath -Value $entry.TrimStart()
    Write-Host "✓ Created SSH config with entry for '$Hostname'" -ForegroundColor Green
}

# Also save the HEADLESS_HOST env var
[System.Environment]::SetEnvironmentVariable("HEADLESS_HOST", "${User}@${IP}", "User")
$env:HEADLESS_HOST = "${User}@${IP}"

Write-Host ""
Write-Host "SSH config: $sshConfigPath" -ForegroundColor Gray
Write-Host ""
Write-Host "You can now connect via:" -ForegroundColor Yellow
Write-Host "  Terminal:  ssh $Hostname" -ForegroundColor Cyan
Write-Host "  VS Code:   Ctrl+Shift+P → Remote-SSH: Connect to Host → $Hostname" -ForegroundColor Cyan
Write-Host "  Dispatch:  .\scripts\remote-dispatch.ps1 -Action status" -ForegroundColor Cyan
Write-Host ""
