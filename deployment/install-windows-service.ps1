<#
.SYNOPSIS
  Installs INGRAIN Employee Resume Management System (iResume) as a persistent Windows Service
  without modifying any existing INGRAIN applications, ports (3001, 3003), databases, or firewall rules.
#>

param(
  [string]$AppDir = "C:\INGRAIN-HR-RESUME",
  [int]$PreferredPort = 3004,
  [string]$ServiceName = "INGRAIN-iResume"
)

$ErrorActionPreference = "Stop"

function Test-PortFree([int]$Port) {
  $inUse = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue
  return ($null -eq $inUse)
}

if (-not (Test-Path $AppDir)) {
  throw "Application folder '$AppDir' does not exist. Copy iResume files there first."
}

Set-Location $AppDir

# 1. Select port 3004 only if free; otherwise pick next available port >= 3005
$SelectedPort = $PreferredPort
while (-not (Test-PortFree $SelectedPort)) {
  Write-Warning "Port $SelectedPort is already in use. Trying next port..."
  $SelectedPort++
  if ($SelectedPort -gt 3050) {
    throw "No available port found between $PreferredPort and 3050."
  }
}
Write-Host "Selected unused port: $SelectedPort" -ForegroundColor Green

# 2. Ensure .env exists and configure PORT + secure JWT_SECRET
if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
}
$envText = Get-Content ".env" -Raw
if ($envText -match "REPLACE_WITH_SECURE_RANDOM_SECRET") {
  $secret = node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  $envText = $envText -replace "REPLACE_WITH_SECURE_RANDOM_SECRET", $secret.Trim()
}
$envText = $envText -replace "(?m)^PORT=\d+", "PORT=$SelectedPort"
Set-Content ".env" $envText -Encoding UTF8

# 3. Install dependencies and build production bundle
Write-Host "Installing dependencies..."
npm ci
Write-Host "Building production frontend..."
npm run build

# 4. Ensure protected storage folders exist
New-Item -ItemType Directory -Force -Path "$AppDir\storage\data" | Out-Null
New-Item -ItemType Directory -Force -Path "$AppDir\storage\uploads" | Out-Null
New-Item -ItemType Directory -Force -Path "$AppDir\storage\backups" | Out-Null
New-Item -ItemType Directory -Force -Path "$AppDir\storage\logs" | Out-Null

# 5. Register persistent Windows Service via NSSM (with auto-recovery)
$nssm = Get-Command nssm -ErrorAction SilentlyContinue
if (-not $nssm) {
  throw "NSSM is not in PATH. Download NSSM and add it to PATH, then re-run this script."
}

$tsxBin = Join-Path $AppDir "node_modules\.bin\tsx.cmd"
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) {
  Write-Host "Updating existing service $ServiceName..."
  & nssm stop $ServiceName | Out-Null
  & nssm remove $ServiceName confirm | Out-Null
}

& nssm install $ServiceName $tsxBin "server.ts"
& nssm set $ServiceName AppDirectory $AppDir
& nssm set $ServiceName DisplayName "INGRAIN Employee Resume Management System (iResume)"
& nssm set $ServiceName Description "INGRAIN Architects recruitment, resume storage, and local Ollama AI portal."
& nssm set $ServiceName Start SERVICE_AUTO_START
& nssm set $ServiceName AppStdout "$AppDir\storage\logs\service-stdout.log"
& nssm set $ServiceName AppStderr "$AppDir\storage\logs\service-stderr.log"
& nssm set $ServiceName AppRotateFiles 1
& nssm set $ServiceName AppRotateBytes 10485760
& nssm set $ServiceName AppExit Default Restart
& nssm set $ServiceName AppRestartDelay 5000

Start-Service -Name $ServiceName
Start-Sleep -Seconds 3

$health = Invoke-RestMethod -Uri "http://127.0.0.1:$SelectedPort/api/health" -TimeoutSec 10
Write-Host "INGRAIN iResume service started successfully on http://127.0.0.1:$SelectedPort" -ForegroundColor Green
Write-Host ($health | ConvertTo-Json -Depth 3)

# 6. Non-invasive check of local Ollama (127.0.0.1:11434) and qwen3:4b availability
try {
  $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
  $modelNames = @($tags.models | ForEach-Object { $_.name })
  if ($modelNames -contains "qwen3:4b") {
    Write-Host "Local Ollama verified on 127.0.0.1:11434 with model 'qwen3:4b' ready." -ForegroundColor Green
  } else {
    Write-Warning "Local Ollama is running, but 'qwen3:4b' was not found. Run: ollama pull qwen3:4b"
  }
} catch {
  Write-Warning "Local Ollama is not reachable on 127.0.0.1:11434 right now. Start Ollama and verify in Settings -> AI Settings."
}

