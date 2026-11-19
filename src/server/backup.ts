import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

export interface BackupEntry {
  id: string;
  createdAt: string;
  dbSizeBytes: number;
  uploadsCount: number;
  path: string;
}

export async function createSystemBackup(params: {
  db: Database.Database;
  uploadDir: string;
  backupDir: string;
  retentionDays?: number;
}): Promise<BackupEntry> {
  const { db, uploadDir, backupDir } = params;
  fs.mkdirSync(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `backup-${stamp}`;
  const targetDir = path.join(backupDir, id);
  const targetUploadsDir = path.join(targetDir, 'uploads');
  fs.mkdirSync(targetUploadsDir, { recursive: true });

  const dbBackupPath = path.join(targetDir, 'iresume.db');
  await db.backup(dbBackupPath);

  let uploadsCount = 0;
  if (fs.existsSync(uploadDir)) {
    const entries = fs.readdirSync(uploadDir);
    for (const file of entries) {
      const src = path.join(uploadDir, file);
      const stat = fs.statSync(src);
      if (stat.isFile()) {
        fs.copyFileSync(src, path.join(targetUploadsDir, file));
        uploadsCount += 1;
      }
    }
  }

  const dbStat = fs.statSync(dbBackupPath);
  const meta: BackupEntry = {
    id,
    createdAt: new Date().toISOString(),
    dbSizeBytes: dbStat.size,
    uploadsCount,
    path: targetDir,
  };
  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8');

  return meta;
}

export function listSystemBackups(backupDir: string): BackupEntry[] {
  if (!fs.existsSync(backupDir)) return [];
  const entries = fs.readdirSync(backupDir);
  const list: BackupEntry[] = [];
  for (const name of entries) {
    const manifestPath = path.join(backupDir, name, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupEntry;
        list.push(parsed);
      } catch {
        // skip corrupted manifest
      }
    }
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
