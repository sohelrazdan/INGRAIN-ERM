# INGRAIN Employee Resume Management System (iResume)

Production full-stack recruitment, candidate document management, and local Ollama AI resume intelligence application for **INGRAIN Architects**.

## Key Capabilities

- **Public Candidate Application Portal (`/`)**: Candidates submit applications directly without signing in (personal details, position applied for, experience, INR salaries, notice period, PDF/DOCX resume, optional portfolio upload & link) and receive a unique Candidate ID confirmation.
- **HR Portal (`HR Login`)**: Role-based access (`Administrator` and `HR User`), executive recruitment dashboard, searchable/filterable candidate database, inline PDF preview and authenticated document downloads, interview scheduling and feedback tracking, job position management, Excel (`.xlsx`) & CSV exports, backups, and full audit history.
- **100% Local Ollama AI (`qwen3:4b`)**: Asynchronous background resume text extraction (PDF via `pdf-parse`, DOCX via `mammoth`) and structured JSON analysis via local Ollama (`http://127.0.0.1:11434`). Zero external/cloud AI APIs. Every completed analysis carries an **"AI Generated — Verify Before Use"** human-oversight notice.
- **Zero Demo Data in Fresh Deployments**: Fresh installations start with `0` candidates, `0` interviews, `0` hardcoded passwords, and a first-run **Initial Administrator Setup** flow. Existing production databases are never wiped on startup.

## Environment Configuration (`.env`)

Copy `.env.example` to `.env`:

```env
PORT=3004
NODE_ENV=production
JWT_SECRET=<generate-with-crypto.randomBytes(48).toString('hex')>
COOKIE_SECURE=false

# Local Ollama AI (never expose port 11434 publicly)
OLLAMA_ENABLED=true
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
OLLAMA_TIMEOUT_MS=180000

# Storage paths
DB_PATH=./storage/data/iresume.db
UPLOAD_DIR=./storage/uploads
BACKUP_DIR=./storage/backups
LOG_DIR=./storage/logs
```

## Quick Start (Development & Testing)

```bash
npm install
npm run dev          # Starts Express + Vite dev server
npm run build        # Builds production frontend bundle into dist/
npm run lint         # TypeScript type-check (tsc --noEmit)
npx tsx --test tests/validation.test.ts tests/server.test.ts
```

## Production Windows Server Deployment

See [`deployment/WINDOWS_SETUP_GUIDE.md`](deployment/WINDOWS_SETUP_GUIDE.md) for full installation instructions into `C:\INGRAIN-HR-RESUME` on port `3004`, including:

- `deployment/install-windows-service.ps1` — Non-invasive port check, build, NSSM Windows Service setup, and Ollama `qwen3:4b` check.
- `deployment/backup.ps1` & `deployment/restore.ps1` — SQLite + uploaded files backup and recovery.
- `deployment/upgrade-and-rollback.ps1` — Controlled upgrade with pre-upgrade snapshot, `/api/health` check, and automatic rollback.
- `deployment/migrations/001-cleanup-demo-data.ts` — Backup-first administrator migration to remove legacy pilot demo records without touching genuine candidates.

## Security & Governance Checklist

- Localhost-only Ollama (`127.0.0.1:11434`); never open port `11434` externally.
- Authenticated document storage outside public web root with file magic-byte validation (`PDF`, `DOCX`, `PPTX`, `JPG`, `PNG`) and 15 MB upload limit.
- Rate-limited public submission (`/api/public/apply`) with honeypot spam protection and rate-limited HR sign-in (`/api/auth/login`).
- Scrypt salted password hashing, HTTP-only JWT sessions, RBAC (`admin` vs `hr_user`), and complete audit logging (`audit_logs`).
- Data retention controls under **Settings → Backups & Server** for explicit backup-first purge of expired archived records.
