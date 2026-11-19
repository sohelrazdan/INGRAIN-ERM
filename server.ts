import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app';
import { StructuredLogger } from './src/server/logger';

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';

async function startServer() {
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
  const logDir = process.env.LOG_DIR
    ? path.resolve(process.cwd(), process.env.LOG_DIR)
    : path.join(storageRoot, 'logs');

  const logger = new StructuredLogger(logDir);

  const { app, db } = createApp({
    dbPath,
    uploadDir,
    backupDir,
    logger,
    jwtSecret: process.env.JWT_SECRET || 'ingrain-iresume-local-server-secret-change-in-env',
    cookieSecure: process.env.COOKIE_SECURE === 'true',
  });

  if (NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info('server_started', {
      port: PORT,
      env: NODE_ENV,
      dbPath,
      uploadDir,
    });
  });

  const shutdown = (signal: string) => {
    logger.info('server_shutting_down', { signal });
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start INGRAIN iResume server:', err);
  process.exit(1);
});
