param(
    [string]$PrimaryUrl = "https://knightrader.space",
    [string]$WwwUrl = "https://www.knightrader.space",
    [int]$AppPort = 3100
)

$ErrorActionPreference = "Continue"

function Write-Status {
    param([string]$Name, [string]$Status, [string]$Detail = "")
    switch ($Status) {
        "OK" { Write-Host "[OK]   $Name - $Detail" -ForegroundColor Green }
        "WARN" { Write-Host "[WARN] $Name - $Detail" -ForegroundColor Yellow }
        "FAIL" { Write-Host "[FAIL] $Name - $Detail" -ForegroundColor Red }
        default { Write-Host "[INFO] $Name - $Detail" -ForegroundColor Cyan }
    }
}

Write-Host ""
Write-Host "KnighTrader Uptime Check - $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -ForegroundColor Cyan
Write-Host ""

# Local listener check
$local = Test-NetConnection 127.0.0.1 -Port $AppPort -WarningAction SilentlyContinue
if ($local.TcpTestSucceeded) {
    Write-Status "Local app port $AppPort" "OK" "Listening on localhost"
} else {
    Write-Status "Local app port $AppPort" "FAIL" "Not listening"
}

# Cloudflared service check
try {
    $svc = Get-Service -Name cloudflared -ErrorAction Stop
    if ($svc.Status -eq "Running") {
        Write-Status "Cloudflared service" "OK" "Running"
    } else {
        Write-Status "Cloudflared service" "FAIL" "Status: $($svc.Status)"
    }
} catch {
    Write-Status "Cloudflared service" "FAIL" "Not installed or unavailable"
}

# Public URL checks
foreach ($url in @($PrimaryUrl, $WwwUrl)) {
    try {
        $resp = Invoke-WebRequest -Uri $url -Method Head -UseBasicParsing -TimeoutSec 15
        if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400) {
            Write-Status $url "OK" "HTTP $($resp.StatusCode)"
        } else {
            Write-Status $url "WARN" "HTTP $($resp.StatusCode)"
        }
    } catch {
        Write-Status $url "FAIL" $_.Exception.Message
    }
}

Write-Host ""
