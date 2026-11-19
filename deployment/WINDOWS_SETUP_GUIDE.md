# INGRAIN Employee Resume Management System (iResume)
## Windows Server Installation, Ollama AI Setup & Operations Guide

Target folder: `C:\INGRAIN-HR-RESUME`  
Target port: `3004` (verified unused before starting; automatically selects next available port if occupied)

> **Server Isolation Guarantee:** This installation does **not** modify Contract Management (`3001`), Project Registration (`3003`), ONLYOFFICE (`8080`), Ollama (`11434`), PostgreSQL, Docker containers, or existing Windows Firewall rules.

---

## 1. Prerequisites on the INGRAIN Windows Server

1. **Node.js 22 LTS** installed (`node -v`).
2. **Local Ollama** installed and bound strictly to localhost (`127.0.0.1:11434`):
   ```powershell
   ollama list
   ollama pull qwen3:4b
   ```
   - Confirm `OLLAMA_HOST=127.0.0.1:11434` (default).
   - **Security:** Never expose port `11434` in Windows Firewall or bind Ollama to `0.0.0.0`.
3. **NSSM (Non-Sucking Service Manager)** in `PATH` for persistent Windows Service execution with auto-restart and log rotation.

---

## 2. Clean Installation into `C:\INGRAIN-HR-RESUME`

1. Copy the application files into `C:\INGRAIN-HR-RESUME`.
2. Open PowerShell **as Administrator** in `C:\INGRAIN-HR-RESUME`.
3. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
4. Generate a strong `JWT_SECRET` and update `.env`:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
5. Verify `.env` settings:
   ```env
   PORT=3004
   NODE_ENV=production
   JWT_SECRET=<generated-96-char-hex-secret>
   COOKIE_SECURE=false
   OLLAMA_ENABLED=true
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=qwen3:4b
   OLLAMA_TIMEOUT_MS=180000
   DB_PATH=C:\INGRAIN-HR-RESUME\storage\data\iresume.db
   UPLOAD_DIR=C:\INGRAIN-HR-RESUME\storage\uploads
   BACKUP_DIR=C:\INGRAIN-HR-RESUME\storage\backups
   LOG_DIR=C:\INGRAIN-HR-RESUME\storage\logs
   ```
6. Run the automated installer & service script:
   ```powershell
   .\deployment\install-windows-service.ps1
   ```
   This verifies port `3004` is free, runs `npm ci && npm run build`, registers the `INGRAIN-iResume` Windows Service, checks `/api/health`, and verifies local Ollama + `qwen3:4b`.

---

## 3. Initial Administrator Setup (Fresh Deployment)

Fresh installations contain **zero demo candidates** and **zero hardcoded HR passwords**.

1. Open `http://127.0.0.1:3004/` — the public **Employee Application Form** loads directly.
2. Click **HR Login** in the top-right header.
3. Because no HR accounts exist yet, iResume displays the **Initial Administrator Setup** screen.
4. Create the primary Administrator account (Full Name, Work Email, strong password of at least 8 characters).
5. Once created, the setup endpoint locks permanently (`403 Forbidden`) and all subsequent visits to **HR Login** display the standard **HR Portal Sign In** form.
6. Inside the HR Portal:
   - Go to **Settings → HR Users** to create individual HR staff accounts (`hr_user` or `admin`).
   - Go to **Settings → AI Settings**, click **Test Connection** and **Test Resume Analysis** to verify `qwen3:4b` end-to-end.

---

## 4. Upgrading an Existing Installation & Optional Demo Cleanup Migration

iResume **never** wipes or deletes records from an existing database on startup.

If upgrading from an earlier pilot build that still has pilot demo candidates in `iresume.db`:
- **Option A (HR Admin UI):** Sign in as Administrator → **Settings → Backups & Server** → **Legacy Demo Data Cleanup Migration** → click **Preview Demo Records** → verify genuine candidates preserved → type `CONFIRM DEMO CLEANUP` → click **Backup & Remove Demo Records**.
- **Option B (CLI Migration):**
  ```powershell
  # Dry-run preview (makes no changes):
  npx tsx deployment/migrations/001-cleanup-demo-data.ts

  # Backup + confirmed cleanup of legacy pilot demo records only:
  npx tsx deployment/migrations/001-cleanup-demo-data.ts --confirm-delete-demo
  ```

---

## 5. Enabling HTTPS Before External / LAN Access

1. Place iResume behind INGRAIN's internal HTTPS reverse proxy (IIS ARR, Caddy, or Nginx) forwarding HTTPS traffic to `http://127.0.0.1:3004`.
2. Set `COOKIE_SECURE=true` in `.env` and restart the service:
   ```powershell
   Restart-Service INGRAIN-iResume
   ```
3. Never expose `11434` (Ollama) outside `127.0.0.1`.

---

## 6. Automated Backups, Restoration & Controlled Upgrades

### Daily Backup (Windows Task Scheduler)
Schedule at `02:00 AM` daily:
```powershell
powershell.exe -ExecutionPolicy Bypass -File C:\INGRAIN-HR-RESUME\deployment\backup.ps1
```

### Restore from Backup
```powershell
.\deployment\restore.ps1 -BackupFolder "C:\INGRAIN-HR-RESUME\storage\backups\backup-2026-11-19_02-00-00"
```

### Controlled Upgrade with Automatic Rollback
```powershell
.\deployment\upgrade-and-rollback.ps1 -ReleaseDir "C:\Temp\iResume-release"
```
To roll back manually to a prior pre-upgrade snapshot:
```powershell
.\deployment\upgrade-and-rollback.ps1 -Rollback -BackupFolder "C:\INGRAIN-HR-RESUME\storage\backups\pre-upgrade-2026-11-19_10-30-00"
```
