import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog } from './audit-log.js';
import { SpotlessDb } from './sqlite-store.js';
import { UndoJournal } from './undo-journal.js';

describe('AuditLog, SpotlessDb, and UndoJournal', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('appends and reads JSONL audit entries', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-audit-'));
    tempDirs.push(dir);
    const log = new AuditLog(path.join(dir, 'audit.jsonl'));

    await log.append({
      timestamp: new Date().toISOString(),
      runId: 'run-1',
      event: 'scan.started',
      status: 'info',
      details: { roots: ['C:\\Temp'] },
    });
    await log.append({
      timestamp: new Date().toISOString(),
      runId: 'run-1',
      actionId: 'act-1',
      event: 'action.executed',
      status: 'success',
      targetPath: 'C:\\Temp\\foo.tmp',
      details: { bytes: 42 },
    });

    const entries = await log.readAll();
    expect(entries).toHaveLength(2);
    expect(entries[1]?.actionId).toBe('act-1');
  });

  it('records, lists, and marks undo entries in SQLite', () => {
    const store = new SpotlessDb(':memory:');
    const journal = new UndoJournal(store);

    journal.record({
      id: 'u1',
      runId: 'run-42',
      actionType: 'move',
      originalPath: 'C:\\Users\\alice\\Downloads\\notes.pdf',
      newPath: 'C:\\Users\\alice\\Documents\\PDFs\\notes.pdf',
      sha256: 'deadbeef',
      sizeBytes: 1024,
      createdAt: '2026-11-28T20:00:00.000Z',
    });

    const list = journal.listByRun('run-42');
    expect(list).toHaveLength(1);
    expect(list[0]?.originalPath).toBe('C:\\Users\\alice\\Downloads\\notes.pdf');
    expect(list[0]?.undoneAt).toBeUndefined();

    journal.markUndone('u1', '2026-11-28T20:05:00.000Z');
    const after = journal.listByRun('run-42');
    expect(after[0]?.undoneAt).toBe('2026-11-28T20:05:00.000Z');

    store.close();
  });
});
