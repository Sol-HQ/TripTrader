#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Read-only hardware/OS/driver/update snapshot for TEO-style Windows workstations.

.NOTES
  Run without admin for most checks. For Minidump listing and DISM/SFC, open an elevated shell.
  Usage: pwsh -ExecutionPolicy Bypass -File scripts/windows-teo-health-audit.ps1
#>
$ErrorActionPreference = 'Continue'

function Section($title) {
  Write-Host "`n=== $title ===" -ForegroundColor Cyan
}

Section 'OS'
Get-CimInstance Win32_OperatingSystem |
  Select-Object Caption, Version, BuildNumber, OSArchitecture,
  @{ N = 'LastBoot'; E = { $_.LastBootUpTime } },
  @{ N = 'UptimeHours'; E = { [math]::Round(((Get-Date) - $_.LastBootUpTime).TotalHours, 2) } }
Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' |
  Select-Object ProductName, DisplayVersion, CurrentBuild, UBR

Section 'BIOS'
Get-CimInstance Win32_BIOS |
  Select-Object Manufacturer, SMBIOSBIOSVersion, @{ N = 'ReleaseDate'; E = { $_.ReleaseDate } }, SerialNumber

Section 'Machine'
Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model
Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer, Product

Section 'CPU / RAM'
Get-CimInstance Win32_Processor |
  Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed
$ramGb = (Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property Capacity -Sum).Sum / 1GB
"{0:N2} GB RAM installed" -f $ramGb
Get-CimInstance Win32_OperatingSystem |
  Select-Object @{ N = 'TotalVisibleGB'; E = { [math]::Round($_.TotalVisibleMemorySize / 1MB, 2) } },
  @{ N = 'FreeGB'; E = { [math]::Round($_.FreePhysicalMemory / 1MB, 2) } }

Section 'GPU'
Get-CimInstance Win32_VideoController |
  Where-Object { $_.Name -notmatch 'Basic|Microsoft' } |
  Select-Object Name, DriverVersion, DriverDate

Section 'Disks'
Get-CimInstance Win32_DiskDrive | Select-Object Model, @{ N = 'SizeGB'; E = { [math]::Round($_.Size / 1GB, 2) } }, Status
try {
  Get-PhysicalDisk | Select-Object FriendlyName, MediaType, HealthStatus, OperationalStatus | Format-Table -AutoSize
} catch { Write-Host $_.Exception.Message }
Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 } |
  Select-Object DeviceID, @{ N = 'FreeGB'; E = { [math]::Round($_.FreeSpace / 1GB, 2) } },
  @{ N = 'TotalGB'; E = { [math]::Round($_.Size / 1GB, 2) } }

Section 'PnP devices not OK'
Get-PnpDevice | Where-Object { $_.Status -ne 'OK' -and $_.Present -eq $true } |
  Select-Object FriendlyName, Class, Status, InstanceId | Format-Table -AutoSize -Wrap

Section 'WHEA (last 7 days, first 5)'
Get-WinEvent -FilterHashtable @{
  LogName   = 'System'
  ProviderName = 'Microsoft-Windows-WHEA-Logger'
  StartTime    = (Get-Date).AddDays(-7)
} -MaxEvents 5 -ErrorAction SilentlyContinue |
  ForEach-Object { "$($_.TimeCreated) [$($_.Id)] $($_.Message.Split("`n")[0..2] -join ' ')" }

Section 'Windows Defender (summary)'
Get-MpComputerStatus -ErrorAction SilentlyContinue |
  Select-Object AntivirusEnabled, RealTimeProtectionEnabled, AntivirusSignatureLastUpdated, RebootRequired

Section 'Services (trading stack)'
@('cloudflared') | ForEach-Object {
  $s = Get-Service -Name $_ -ErrorAction SilentlyContinue
  if ($s) { $s | Select-Object Name, Status, StartType } else { "Service not found: $_" }
}

Section 'winget upgrades (if any)'
$wg = Get-Command winget -ErrorAction SilentlyContinue
if ($wg) { winget upgrade 2>&1 } else { 'winget not found' }

Section 'Pending reboot (registry hints)'
@(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired',
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
) | ForEach-Object { if (Test-Path $_) { "PENDING KEY: $_"; Get-ItemProperty $_ } }

if (-not (Test-Path 'C:\Windows\Minidump')) {
  Write-Host 'Minidump: path not visible (use elevated shell to list BSOD artifacts).'
} else {
  try {
    $m = Get-ChildItem 'C:\Windows\Minidump' -ErrorAction Stop | Sort-Object LastWriteTime -Descending | Select-Object -First 5
    Section 'Recent minidumps'
    $m | Format-Table Name, LastWriteTime, Length
  } catch {
    Write-Host 'Minidump: access denied — run this script elevated to read C:\Windows\Minidump.'
  }
}

Write-Host "`nDone. For firmware/driver installs use HP Support Assistant or hp.com; for AMD GPU use amd.com/support.`n" -ForegroundColor DarkGray
