import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

export class StructuredLogger {
  private logFilePath: string | null = null;

  constructor(logDir?: string) {
    if (logDir) {
      fs.mkdirSync(logDir, { recursive: true });
      this.logFilePath = path.join(logDir, 'iresume.log');
    }
  }

  private write(level: LogLevel, event: string, context: Record<string, unknown> = {}) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: 'ingrain-iresume',
      event,
      ...context,
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else if (process.env.NODE_ENV !== 'test') {
      console.log(line);
    }
    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, `${line}\n`, 'utf8');
      } catch {
        // Ignore disk log write errors so application stays responsive
      }
    }
  }

  info(event: string, context?: Record<string, unknown>) {
    this.write('info', event, context);
  }

  warn(event: string, context?: Record<string, unknown>) {
    this.write('warn', event, context);
  }

  error(event: string, context?: Record<string, unknown>) {
    this.write('error', event, context);
  }
}
