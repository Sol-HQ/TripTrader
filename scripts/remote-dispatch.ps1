<#
.SYNOPSIS
    Remote command dispatch from primary machine to headless Ryzen box.
.DESCRIPTION
    Sends commands to the headless machine via SSH. Use this from your
    primary workstation to run builds, start services, check status, etc.
    on the remote machine without leaving your current VS Code session.

    SETUP: Set $HEADLESS_HOST below or pass -Host parameter.
.EXAMPLE
    .\remote-dispatch.ps1 -Action status
    .\remote-dispatch.ps1 -Action build
    .\remote-dispatch.ps1 -Action start-bot
    .\remote-dispatch.ps1 -Action pull
    .\remote-dispatch.ps1 -Command "pnpm typecheck"
#>

param(
    [Parameter()]
    [ValidateSet("status", "build", "start-bot", "stop-bot", "start-ui", "pull", "ollama-status", "custom")]
    [string]$Action = "status",

    [Parameter()]
    [string]$Command,

    [Parameter()]
    [string]$Host = $env:HEADLESS_HOST  # Set via: $env:HEADLESS_HOST = "user@192.168.x.x"
)

if (-not $Host) {
    Write-Host "ERROR: Set HEADLESS_HOST first:" -ForegroundColor Red
    Write-Host '  $env:HEADLESS_HOST = "chris@192.168.1.100"' -ForegroundColor Yellow
    Write-Host '  # Or permanently:' -ForegroundColor Yellow
    Write-Host '  [System.Environment]::SetEnvironmentVariable("HEADLESS_HOST", "chris@192.168.1.100", "User")' -ForegroundColor Yellow
    exit 1
}

$repoPath = "F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack"

$commands = @{
    "status" = @(
        "Write-Host '=== System ===' -ForegroundColor Cyan"
        "Get-Process node -ErrorAction SilentlyContinue | Select-Object Id, CPU, WorkingSet64 | Format-Table"
        "Write-Host '=== Git ===' -ForegroundColor Cyan"
        "cd '$repoPath'; git log --oneline -3"
        "Write-Host '=== Ollama ===' -ForegroundColor Cyan"
        "ollama list 2>&1"
    ) -join "; "

    "build" = "cd '$repoPath\services\trading-bot'; pnpm typecheck; cd '$repoPath\apps\ops-console'; pnpm exec next build"

    "start-bot" = "cd '$repoPath\services\trading-bot'; Start-Process -NoNewWindow pnpm -ArgumentList 'dev'"

    "stop-bot" = "Get-Process -Name node -ErrorAction SilentlyContinue | Stop-Process -Force; Write-Host 'All node processes stopped'"

    "start-ui" = "cd '$repoPath\apps\ops-console'; Start-Process -NoNewWindow pnpm -ArgumentList 'exec','next','dev','--port','3001'"

    "pull" = "cd '$repoPath'; git pull origin main; pnpm install"

    "ollama-status" = "ollama list; ollama ps"
}

if ($Action -eq "custom" -and $Command) {
    $remoteCmd = $Command
} elseif ($commands.ContainsKey($Action)) {
    $remoteCmd = $commands[$Action]
} else {
    Write-Host "Unknown action: $Action" -ForegroundColor Red
    exit 1
}

Write-Host "┌─ Dispatching to $Host ─┐" -ForegroundColor Cyan
Write-Host "│ Action: $Action" -ForegroundColor White
Write-Host "└────────────────────────┘" -ForegroundColor Cyan
Write-Host ""

# Execute via SSH
ssh $Host "powershell -NoProfile -Command `"$remoteCmd`""
