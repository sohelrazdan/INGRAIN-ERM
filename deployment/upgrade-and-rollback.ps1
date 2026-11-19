<#
.SYNOPSIS
  Safe Upgrade and Rollback script for INGRAIN Employee Resume Management System (iResume).
  Always backs up database, uploads, and current application code before applying updates.
  Never touches ports 3001, 3003, 8080, 11434, PostgreSQL, Docker, ONLYOFFICE, or firewall rules.

.EXAMPLE
  # Upgrade from extracted release folder:
  .\deployment\upgrade-and-rollback.ps1 -ReleaseDir "C:\Temp\iResume-release"

.EXAMPLE
  # Roll back to a previous release + data snapshot:
  .\deployment\upgrade-and-rollback.ps1 -Rollback -BackupFolder "C:\INGRAIN-HR-RESUME\storage\backups\pre-upgrade-2026-11-19_10-30-00"
#>

param(
  [string]$AppDir = "C:\INGRAIN-HR-RESUME",
  [string]$ServiceName = "INGRAIN-iResume",
  [string]$ReleaseDir = "",
  [switch]$Rollback,
  [string]$BackupFolder = ""
)

$ErrorActionPreference = "Stop"

function Get-ConfiguredPort([string]$EnvPath) {
  if (Test-Path $EnvPath) {
    $match = Select-String -Path $EnvPath -Pattern "^PORT=(\d+)" | Select-Object -First 1
    if ($match) { return [int]$match.Matches[0].Groups[1].Value }
  }
  return 3004
}

$EnvFile = Join-Path $AppDir ".env"
$Port = Get-ConfiguredPort $EnvFile

if ($Rollback) {
  if (-not $BackupFolder -or -not (Test-Path $BackupFolder)) {
    throw "Specify a valid -BackupFolder created by backup.ps1 or upgrade-and-rollback.ps1."
  }
  Write-Host "Rolling back INGRAIN iResume from $BackupFolder..." -ForegroundColor Yellow
  Stop-Service -Name $ServiceName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2

  $CodeBackup = Join-Path $BackupFolder "app-code"
  if (Test-Path $CodeBackup) {
    robocopy $CodeBackup $AppDir /E /XD storage node_modules .git /XF .env | Out-Null
  }

  $DbBackup = Join-Path $BackupFolder "iresume.db"
  if (Test-Path $DbBackup) {
    Copy-Item $DbBackup (Join-Path $AppDir "storage\data\iresume.db") -Force
  }

  $UploadsBackup = Join-Path $BackupFolder "uploads"
  if (Test-Path $UploadsBackup) {
    robocopy $UploadsBackup (Join-Path $AppDir "storage\uploads") /MIR | Out-Null
  }

  Set-Location $AppDir
  npm ci
  npm run build
  Start-Service -Name $ServiceName
  Start-Sleep -Seconds 3

  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 10
  Write-Host "Rollback complete and verified on port $Port." -ForegroundColor Green
  Write-Host ($health | ConvertTo-Json -Depth 3)
  exit 0
}

if (-not $ReleaseDir -or -not (Test-Path $ReleaseDir)) {
  throw "Provide -ReleaseDir pointing to the extracted iResume update folder."
}

$Stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$SnapshotDir = Join-Path $AppDir "storage\backups\pre-upgrade-$Stamp"
New-Item -ItemType Directory -Force -Path $SnapshotDir | Out-Null

Write-Host "1. Creating pre-upgrade snapshot in $SnapshotDir..." -ForegroundColor Cyan
Stop-Service -Name $ServiceName -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

$DbFile = Join-Path $AppDir "storage\data\iresume.db"
if (Test-Path $DbFile) {
  Copy-Item $DbFile (Join-Path $SnapshotDir "iresume.db") -Force
}
$UploadsDir = Join-Path $AppDir "storage\uploads"
if (Test-Path $UploadsDir) {
  robocopy $UploadsDir (Join-Path $SnapshotDir "uploads") /E | Out-Null
}
robocopy $AppDir (Join-Path $SnapshotDir "app-code") /E /XD storage node_modules dist .git /XF .env | Out-Null

try {
  Write-Host "2. Copying updated source files (preserving .env and storage\)..." -ForegroundColor Cyan
  robocopy $ReleaseDir $AppDir /E /XD storage node_modules .git /XF .env | Out-Null

  Set-Location $AppDir
  Write-Host "3. Installing dependencies and rebuilding production bundle..." -ForegroundColor Cyan
  npm ci
  npm run build

  Write-Host "4. Starting $ServiceName and verifying /api/health..." -ForegroundColor Cyan
  Start-Service -Name $ServiceName
  Start-Sleep -Seconds 4

  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 10
  if ($health.status -ne "ok") {
    throw "Health endpoint returned non-ok status."
  }
  Write-Host "Upgrade succeeded! Snapshot retained at $SnapshotDir" -ForegroundColor Green
  Write-Host ($health | ConvertTo-Json -Depth 3)
} catch {
  Write-Error "Upgrade failed: $_. Initiating automatic rollback from $SnapshotDir..."
  & $PSCommandPath -AppDir $AppDir -ServiceName $ServiceName -Rollback -BackupFolder $SnapshotDir
  exit 1
}
