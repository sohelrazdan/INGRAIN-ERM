/**
 * INGRAIN iResume — Administrator-Only Legacy Demo Cleanup Migration (001)
 *
 * Safely inspects an existing iResume SQLite database for pre-production pilot
 * demo records, creates a full database + uploads backup FIRST, and removes ONLY
 * confirmed legacy demo candidate records when invoked with `--confirm-delete-demo`.
 *
 * Genuine candidate records, production uploaded resumes/portfolios, interviews,
 * HR users, job positions, and audit history are ALWAYS preserved.
 *
 * Usage (Dry-Run Preview — safe, makes zero modifications):
 *   npx tsx deployment/migrations/001-cleanup-demo-data.ts
 *
 * Usage (Backup + Confirmed Cleanup):
 *   npx tsx deployment/migrations/001-cleanup-demo-data.ts --confirm-delete-demo
 */

import 'dotenv/config';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createSystemBackup } from '../../src/server/backup';
import { executeLegacyDemoCleanup, previewLegacyDemoData } from '../../src/server/db';

async function main() {
  const confirmed = process.argv.includes('--confirm-delete-demo');
  const storageRoot = path.resolve(process.cwd(), 'storage');
  const dbPath = process.env.DB_PATH
    ? path.resolve(process.cwd(), process.env.DB_PATH)
    : path.join(storageRoot, 'data', 'iresume.db');
  const uploadDir = process.env.UPLOAD_DIR
    ? path.resolve(process.cwd(), process.env.UPLOAD_DIR)
    : path.join(storageRoot, 'uploads');
  const backupDir = process.env.BACKUP_DIR
    ? path.resolve(process.cwd(), process.env.BACKUP_DIR)
    : path.join(storageRoot, 'backups');

  console.log('INGRAIN iResume — Legacy Demo Data Cleanup Migration');
  console.log(`Database : ${dbPath}`);
  console.log(`Uploads  : ${uploadDir}`);
  console.log(`Backups  : ${backupDir}\n`);

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');

  try {
    const preview = previewLegacyDemoData(db);
    console.log(`Legacy demo candidates matched     : ${preview.candidateCount}`);
    console.log(`Genuine candidates to be preserved : ${preview.genuineCandidatesPreserved}`);

    if (preview.candidates.length > 0) {
      console.log('\nRecords identified as legacy pilot demo data:');
      for (const c of preview.candidates) {
        console.log(`  - [${c.candidateCode}] ${c.fullName} <${c.email}>`);
      }
    }

    if (preview.candidateCount === 0) {
      console.log('\nNo legacy demo candidate records found. Nothing to clean up.');
      return;
    }

    if (!confirmed) {
      console.log(
        '\nDRY RUN COMPLETE — No changes were made.\nRe-run with --confirm-delete-demo to create a full backup and delete only the listed demo records.'
      );
      return;
    }

    console.log('\nCreating mandatory pre-cleanup backup...');
    const backup = await createSystemBackup({ db, uploadDir, backupDir });
    console.log(`Backup created: ${backup.path} (${backup.uploadsCount} upload(s) copied)`);

    const result = executeLegacyDemoCleanup({
      db,
      uploadDir,
      actor: {
        id: null,
        fullName: 'CLI Administrator Migration',
        role: 'admin',
      },
      ipAddress: '127.0.0.1',
    });

    console.log('\nCleanup completed safely:');
    console.log(`  - Legacy demo candidates removed : ${result.deletedCandidates}`);
    console.log(`  - Legacy demo files removed      : ${result.deletedFiles}`);
    console.log(`  - Genuine candidates preserved   : ${result.preservedCandidates}`);
    console.log('  - Audit log entry recorded       : DEMO_DATA_CLEANUP');
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
