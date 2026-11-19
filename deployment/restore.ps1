<#
.SYNOPSIS
  Restores INGRAIN iResume database and uploaded documents from a backup snapshot safely.
#>

param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFolder,
  [string]$AppDir = "C:\INGRAIN-HR-RESUME",
  [string]$ServiceName = "INGRAIN-iResume"
)

$ErrorActionPreference = "Stop"

$sourceDb = Join-Path $BackupFolder "iresume.db"
$sourceUploads = Join-Path $BackupFolder "uploads"

if (-not (Test-Path $sourceDb)) {
  throw "Invalid backup folder: iresume.db not found in $BackupFolder"
}

$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -eq "Running") {
  Write-Host "Stopping $ServiceName..."
  Stop-Service -Name $ServiceName -Force
}

$stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$safetyDir = Join-Path $AppDir "storage\backups\pre-restore-$stamp"
New-Item -ItemType Directory -Force -Path $safetyDir | Out-Null

$liveDb = Join-Path $AppDir "storage\data\iresume.db"
if (Test-Path $liveDb) {
  Copy-Item $liveDb (Join-Path $safetyDir "iresume.db") -Force
}

# Remove stale WAL/SHM files before restoring snapshot
Remove-Item "$liveDb-wal","$liveDb-shm" -Force -ErrorAction SilentlyContinue
Copy-Item $sourceDb $liveDb -Force

$liveUploads = Join-Path $AppDir "storage\uploads"
if (Test-Path $sourceUploads) {
  New-Item -ItemType Directory -Force -Path $liveUploads | Out-Null
  Copy-Item -Path "$sourceUploads\*" -Destination $liveUploads -Recurse -Force -ErrorAction SilentlyContinue
}

if ($svc) {
  Write-Host "Starting $ServiceName..."
  Start-Service -Name $ServiceName
}

Write-Host "Restore completed from $BackupFolder (pre-restore copy saved at $safetyDir)." -ForegroundColor Green
