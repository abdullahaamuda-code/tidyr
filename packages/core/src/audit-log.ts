import fs from 'node:fs/promises';
import path from 'node:path';
import { AuditLogEntrySchema, type AuditLogEntry } from './schemas.js';

/**
 * Append-only JSONL audit logger for all Spotless operations.
 */
export class AuditLog {
  public readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  public async append(entry: AuditLogEntry): Promise<void> {
    const validated = AuditLogEntrySchema.parse(entry);
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(validated) + '\n', 'utf8');
  }

  public async readAll(): Promise<AuditLogEntry[]> {
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      const lines = content
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      return lines.map((line) => AuditLogEntrySchema.parse(JSON.parse(line) as unknown));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }
  }
}
