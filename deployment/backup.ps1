<#
.SYNOPSIS
  Creates a consistent backup of INGRAIN iResume SQLite database and uploaded candidate files.
#>

param(
  [string]$AppDir = "C:\INGRAIN-HR-RESUME",
  [int]$RetentionDays = 30
)

$ErrorActionPreference = "Stop"

$stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$backupRoot = Join-Path $AppDir "storage\backups"
$targetDir = Join-Path $backupRoot "backup-$stamp"
$uploadsTarget = Join-Path $targetDir "uploads"

New-Item -ItemType Directory -Force -Path $uploadsTarget | Out-Null

# Use Node + better-sqlite3 online backup API so running WAL transactions remain consistent
$dbSource = Join-Path $AppDir "storage\data\iresume.db"
$dbDest = Join-Path $targetDir "iresume.db"

if (-not (Test-Path $dbSource)) {
  throw "Database file not found at $dbSource"
}

Push-Location $AppDir
try {
  node -e "const Database=require('better-sqlite3');const db=new Database(process.argv[1],{readonly:true});db.backup(process.argv[2]).then(()=>{db.close();process.exit(0);}).catch(e=>{console.error(e);process.exit(1);});" "$dbSource" "$dbDest"
} finally {
  Pop-Location
}

$uploadsSource = Join-Path $AppDir "storage\uploads"
if (Test-Path $uploadsSource) {
  Copy-Item -Path "$uploadsSource\*" -Destination $uploadsTarget -Recurse -Force -ErrorAction SilentlyContinue
}

# Retention cleanup
Get-ChildItem -Path $backupRoot -Directory -Filter "backup-*" |
  Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-$RetentionDays) } |
  Remove-Item -Recurse -Force

Write-Host "Backup completed: $targetDir" -ForegroundColor Green
