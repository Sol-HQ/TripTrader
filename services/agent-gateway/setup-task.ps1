# Creates a Windows Scheduled Task to run the Agent Gateway at system startup.
# Run this script as Administrator on TEO.

$trigger = New-ScheduledTaskTrigger -AtStartup
$action = New-ScheduledTaskAction `
    -Execute 'cmd.exe' `
    -Argument '/c C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway\start-gateway.bat' `
    -WorkingDirectory 'C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway'
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -RunLevel 'Highest'
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
    -TaskName 'AgentGateway' `
    -Trigger $trigger `
    -Action $action `
    -Principal $principal `
    -Settings $settings `
    -Force

Write-Host "AgentGateway task created. It will auto-start on boot."
Write-Host "To start now: schtasks /run /tn AgentGateway"
Write-Host "To check status: schtasks /query /tn AgentGateway"
