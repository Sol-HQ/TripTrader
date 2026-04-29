param(
    [string]$PrimaryUrl = "https://knightrader.space",
    [string]$OpsTaskName = "KnighTrader-OpsConsole",
    [int]$AppPort = 3100,
    [int]$Retries = 3
)

$ErrorActionPreference = "Continue"

function Test-AppPort {
    try {
        $result = Test-NetConnection 127.0.0.1 -Port $AppPort -WarningAction SilentlyContinue
        return [bool]$result.TcpTestSucceeded
    } catch {
        return $false
    }
}

function Test-Url {
    try {
        $resp = Invoke-WebRequest -Uri $PrimaryUrl -Method Head -UseBasicParsing -TimeoutSec 10
        return $resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400
    } catch {
        return $false
    }
}

for ($i = 1; $i -le $Retries; $i++) {
    $portOk = Test-AppPort
    $svc = Get-Service -Name cloudflared -ErrorAction SilentlyContinue
    $svcOk = $svc -and $svc.Status -eq "Running"
    $urlOk = Test-Url

    if ($portOk -and $svcOk -and $urlOk) {
        Write-Output "OK: app/tunnel/url healthy"
        exit 0
    }

    if (-not $portOk) {
        schtasks /Run /TN $OpsTaskName | Out-Null
    }

    if (-not $svcOk) {
        Start-Service -Name cloudflared -ErrorAction SilentlyContinue
    }

    Start-Sleep -Seconds ([Math]::Min(15, 5 * $i))
}

Write-Output "FAIL: watchdog could not recover stack"
exit 1

