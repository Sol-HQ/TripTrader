<#
.SYNOPSIS
    Install the Agent Gateway as a Windows Scheduled Task that starts on boot.

.DESCRIPTION
    Creates a scheduled task "KnighTrader-AgentGateway" that:
    - Starts on system boot (before any user logs in)
    - Runs as the iokit user
    - Restarts on failure (up to 3 times)
    - Logs stdout/stderr to C:\Users\iokit\gateway-service.log

.EXAMPLE
    # Run on TEO as Administrator:
    .\scripts\install-gateway-service.ps1
#>

$ErrorActionPreference = "Stop"

$TaskName = "KnighTrader-AgentGateway"
$GatewayDir = "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway"
$LogFile = "C:\Users\iokit\gateway-service.log"
$NodePath = (Get-Command node -ErrorAction Stop).Source

# Unregister existing task if present
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
    Write-Host "Removing existing task '$TaskName'..." -ForegroundColor Yellow
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

# Create a wrapper script that sets the working directory and runs the gateway
$wrapperPath = "C:\Users\iokit\start-gateway.cmd"
$wrapperContent = @"
@echo off
cd /d "$GatewayDir"
"$NodePath" node_modules\tsx\dist\cli.mjs src/index.ts >> "$LogFile" 2>&1
"@
Set-Content -Path $wrapperPath -Value $wrapperContent -Encoding ASCII

Write-Host "Created wrapper: $wrapperPath" -ForegroundColor Green

# Create the scheduled task
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$wrapperPath`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 365)

# Run as iokit user — will prompt for password
$principal = New-ScheduledTaskPrincipal -UserId "teo\iokit" -LogonType ServiceAccount -RunLevel Highest

try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "KnighTrader Agent Gateway — dual Ollama agents on port 4400" | Out-Null
    Write-Host "[OK] Scheduled task '$TaskName' created" -ForegroundColor Green
    Write-Host "     Starts on boot, restarts on failure (3x), runs as iokit" -ForegroundColor White
} catch {
    Write-Host "[WARN] Could not create with ServiceAccount. Trying interactive..." -ForegroundColor Yellow
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description "KnighTrader Agent Gateway — dual Ollama agents on port 4400" | Out-Null
    Write-Host "[OK] Scheduled task created (interactive logon)" -ForegroundColor Green
}

# Start it now
Start-ScheduledTask -TaskName $TaskName
Write-Host "[OK] Gateway starting..." -ForegroundColor Green

Start-Sleep -Seconds 8
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:4400/api/health" -TimeoutSec 5
    Write-Host "[OK] Gateway responding: $($health | ConvertTo-Json -Compress)" -ForegroundColor Green
} catch {
    Write-Host "[WARN] Gateway not yet responding — check log: $LogFile" -ForegroundColor Yellow
    if (Test-Path $LogFile) {
        Write-Host "Last 5 lines of log:" -ForegroundColor White
        Get-Content $LogFile -Tail 5
    }
}
