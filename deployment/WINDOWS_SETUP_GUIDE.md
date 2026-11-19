# INGRAIN Employee Resume Management System (iResume)
## Windows Server Installation, Operations & Safe Upgrade Guide

Target folder: `C:\INGRAIN-HR-RESUME`  
Target port: `3004` (only if available; automatically falls back to the next unused port such as `3005`)

> **Isolation Guarantee:** This installation does **not** modify Contract Management (`3001`), Project Registration (`3003`), existing Windows Firewall rules, PostgreSQL databases, Docker containers, or ONLYOFFICE services.

---

## 1. Prerequisites on the INGRAIN Windows Server

1. **Node.js 22 LTS** installed (`node -v`).
2. **Local Ollama** installed and bound to loopback only (`127.0.0.1:11434`).
   - Verify with PowerShell:
     ```powershell
     ollama list
     ```
   - Pull a recommended local model if not already installed:
     ```powershell
     ollama pull llama3.1:8b
     ```
   - **Security:** Keep `OLLAMA_HOST=127.0.0.1:11434`. Never bind Ollama to `0.0.0.0` or open port `11434` in Windows Firewall.
3. **NSSM (Non-Sucking Service Manager)** in `PATH` or `C:\Tools\nssm\nssm.exe` for persistent Windows Service management with automatic restart recovery.

---

## 2. Clean Installation into `C:\INGRAIN-HR-RESUME`

1. Copy the application files into `C:\INGRAIN-HR-RESUME`.
2. Open PowerShell **as Administrator** in `C:\INGRAIN-HR-RESUME`.
3. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
4. Generate a strong `JWT_SECRET` and set it in `.env`:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
5. Edit `.env` to confirm:
   - `PORT=3004` (verify port availability first — see Step 6)
   - `NODE_ENV=production`
   - `OLLAMA_BASE_URL=http://127.0.0.1:11434`
   - `OLLAMA_MODEL=<your-installed-model-name>`
   - `DB_PATH=C:\INGRAIN-HR-RESUME\storage\data\iresume.db`
   - `UPLOAD_DIR=C:\INGRAIN-HR-RESUME\storage\uploads`
   - `BACKUP_DIR=C:\INGRAIN-HR-RESUME\storage\backups`
   - `LOG_DIR=C:\INGRAIN-HR-RESUME\storage\logs`
6. Run the automated installer & Windows Service registration script:
   ```powershell
   .\deployment\install-windows-service.ps1
   ```
   This script:
   - Checks whether port `3004` is free (without touching `3001`, `3003`, or any existing app).
   - Runs `npm ci` and `npm run build`.
   - Registers the persistent `INGRAIN-iResume` Windows Service with automatic restart on failure and stdout/stderr log rotation.
   - Verifies `http://127.0.0.1:<PORT>/api/health` returns `"status": "ok"`.

---

## 3. Initial Security Hardening (First Login)

1. Open `http://127.0.0.1:3004` on the server (or via your internal reverse proxy).
2. Sign in with the bootstrap Administrator account:
   - Email: `admin@ingrainarchitects.com`
   - Initial Password: `IngrainAdmin@2026`
3. Immediately navigate to **Settings → My Account** and change the Administrator password.
4. Navigate to **Settings → HR Users** to create individual HR User accounts and deactivate/change the password of the default HR account (`hr@ingrainarchitects.com`).
5. Navigate to **Settings → Local Ollama AI**, click **Test Ollama Connection**, select your installed local model, and click **Save Configuration**.

---

## 4. Enabling HTTPS Before Remote Access

Before enabling access outside `localhost`:
1. Place iResume behind INGRAIN's internal HTTPS reverse proxy (IIS ARR, Caddy, or Nginx) forwarding HTTPS traffic to `http://127.0.0.1:3004`.
2. Set `COOKIE_SECURE=true` in `.env` and restart the `INGRAIN-iResume` service:
   ```powershell
   Restart-Service INGRAIN-iResume
   ```
3. Never expose port `11434` (Ollama) to LAN or the public internet.

---

## 5. Automated Backups & Restoration

### Automated Daily Backup (Windows Task Scheduler)
Schedule `C:\INGRAIN-HR-RESUME\deployment\backup.ps1` daily at `02:00 AM`:
```powershell
powershell.exe -ExecutionPolicy Bypass -File C:\INGRAIN-HR-RESUME\deployment\backup.ps1
```
- Backs up SQLite database (`iresume.db`) safely and copies all uploaded resumes/portfolios (`storage\uploads`) into `C:\INGRAIN-HR-RESUME\storage\backups\backup-<timestamp>`.
- Prunes backups older than 30 days automatically.

### Disaster Recovery / Restore Procedure
```powershell
.\deployment\restore.ps1 -BackupFolder "C:\INGRAIN-HR-RESUME\storage\backups\backup-2026-11-19_02-00-00"
```
The script stops `INGRAIN-iResume`, archives current data as a safety snapshot, restores `iresume.db` and `storage\uploads`, restarts the service, and checks `/api/health`.

---

## 6. Safe Upgrade Instructions

1. Run a fresh backup first:
   ```powershell
   .\deployment\backup.ps1
   ```
2. Stop the service:
   ```powershell
   Stop-Service INGRAIN-iResume
   ```
3. Copy updated application source files into `C:\INGRAIN-HR-RESUME` (never overwrite `.env` or the `storage\` folder).
4. Install updated packages and rebuild frontend assets:
   ```powershell
   npm ci
   npm run build
   ```
5. Start the service (versioned SQLite migrations run automatically and safely on startup):
   ```powershell
   Start-Service INGRAIN-iResume
   ```
6. Verify health:
   ```powershell
   Invoke-RestMethod http://127.0.0.1:3004/api/health
   ```
