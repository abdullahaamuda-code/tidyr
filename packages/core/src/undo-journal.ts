import { UndoEntrySchema, type ActionType, type UndoEntry } from './schemas.js';
import type { SpotlessDb } from './sqlite-store.js';

interface UndoRow {
  id: string;
  run_id: string;
  action_type: string;
  original_path: string;
  new_path: string | null;
  quarantine_id: string | null;
  sha256: string | null;
  size_bytes: number;
  created_at: string;
  undone_at: string | null;
}

/**
 * Manages the SQLite-backed undo journal for reversible moves and quarantines.
 */
export class UndoJournal {
  private readonly store: SpotlessDb;

  constructor(store: SpotlessDb) {
    this.store = store;
  }

  public record(entry: UndoEntry): void {
    const v = UndoEntrySchema.parse(entry);
    const stmt = this.store.db.prepare(`
      INSERT INTO undo_journal (
        id, run_id, action_type, original_path, new_path,
        quarantine_id, sha256, size_bytes, created_at, undone_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      v.id,
      v.runId,
      v.actionType,
      v.originalPath,
      v.newPath ?? null,
      v.quarantineId ?? null,
      v.sha256 ?? null,
      v.sizeBytes,
      v.createdAt,
      v.undoneAt ?? null
    );
  }

  public listByRun(runId: string): UndoEntry[] {
    const rows = this.store.db
      .prepare('SELECT * FROM undo_journal WHERE run_id = ? ORDER BY created_at DESC')
      .all(runId) as unknown as UndoRow[];
    return rows.map((r) => this.mapRow(r));
  }

  public markUndone(id: string, undoneAt: string = new Date().toISOString()): void {
    this.store.db
      .prepare('UPDATE undo_journal SET undone_at = ? WHERE id = ?')
      .run(undoneAt, id);
  }

  private mapRow(r: UndoRow): UndoEntry {
    return {
      id: r.id,
      runId: r.run_id,
      actionType: r.action_type as ActionType,
      originalPath: r.original_path,
      ...(r.new_path !== null ? { newPath: r.new_path } : {}),
      ...(r.quarantine_id !== null ? { quarantineId: r.quarantine_id } : {}),
      ...(r.sha256 !== null ? { sha256: r.sha256 } : {}),
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      ...(r.undone_at !== null ? { undoneAt: r.undone_at } : {}),
    };
  }
}
