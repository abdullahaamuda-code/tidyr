import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';

const require = createRequire(import.meta.url);
const localWasmDir = path.dirname(fileURLToPath(import.meta.url));
const wasmDir = fs.existsSync(path.join(localWasmDir, 'sql-wasm.wasm'))
  ? localWasmDir
  : path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));

const SQL = await initSqlJs({
  locateFile: (file: string) => path.join(wasmDir, file),
});

export interface PreparedStatement {
  run(...params: SqlValue[]): void;
  get(...params: SqlValue[]): Record<string, SqlValue> | undefined;
  all(...params: SqlValue[]): Array<Record<string, SqlValue>>;
}

export interface CompatDb {
  exec(sql: string): void;
  prepare(sql: string): PreparedStatement;
  close(): void;
}

/**
 * SQLite persistence layer (backed by `sql.js` WASM for universal Node 24 & Electron 33 compatibility)
 * for scan runs, findings, plans, undo journal, learned rules, question queue, and settings metadata.
 */
export class SpotlessDb {
  private readonly rawDb: SqlJsDatabase;
  private readonly dbPath: string;
  public readonly db: CompatDb;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      if (fs.existsSync(dbPath)) {
        const buf = fs.readFileSync(dbPath);
        this.rawDb = new SQL.Database(buf);
      } else {
        this.rawDb = new SQL.Database();
      }
    } else {
      this.rawDb = new SQL.Database();
    }

    const persist = (): void => {
      if (this.dbPath !== ':memory:') {
        fs.writeFileSync(this.dbPath, Buffer.from(this.rawDb.export()));
      }
    };

    const rawDb = this.rawDb;
    this.db = {
      exec(sql: string): void {
        rawDb.exec(sql);
        persist();
      },
      prepare(sql: string): PreparedStatement {
        return {
          run(...params: SqlValue[]): void {
            rawDb.run(sql, params);
            persist();
          },
          get(...params: SqlValue[]): Record<string, SqlValue> | undefined {
            const stmt = rawDb.prepare(sql);
            try {
              stmt.bind(params);
              if (stmt.step()) {
                return stmt.getAsObject();
              }
              return undefined;
            } finally {
              stmt.free();
            }
          },
          all(...params: SqlValue[]): Array<Record<string, SqlValue>> {
            const stmt = rawDb.prepare(sql);
            const rows: Array<Record<string, SqlValue>> = [];
            try {
              stmt.bind(params);
              while (stmt.step()) {
                rows.push(stmt.getAsObject());
              }
              return rows;
            } finally {
              stmt.free();
            }
          },
        };
      },
      close(): void {
        persist();
        rawDb.close();
      },
    };

    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS scan_runs (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        total_bytes INTEGER NOT NULL DEFAULT 0,
        finding_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS findings (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        kind TEXT NOT NULL,
        category TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        reason TEXT NOT NULL,
        regen_cost TEXT NOT NULL,
        requires_admin INTEGER NOT NULL,
        last_modified TEXT NOT NULL,
        meta_json TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES scan_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        phase TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0,
        plan_hash TEXT NOT NULL,
        executed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS actions (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        type TEXT NOT NULL,
        target_path TEXT NOT NULL,
        destination_path TEXT,
        command TEXT,
        tier TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error_message TEXT,
        FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS undo_journal (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        original_path TEXT NOT NULL,
        new_path TEXT,
        quarantine_id TEXT,
        sha256 TEXT,
        size_bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        undone_at TEXT
      );

      CREATE TABLE IF NOT EXISTS learned_rules (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL,
        destination TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL,
        answer_json TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        answered_at TEXT
      );

      CREATE TABLE IF NOT EXISTS settings_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  public close(): void {
    this.db.close();
  }
}
