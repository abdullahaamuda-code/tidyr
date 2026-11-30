import crypto from 'node:crypto';
import type { LearnedRuleSummary } from '@spotless/llm';
import type { SpotlessDb } from './sqlite-store.js';

export interface PendingQuestion {
  id: string;
  runId: string;
  filePath: string;
  prompt: string;
  options: string[];
  status: 'pending' | 'answered';
  createdAt: string;
}

export interface QuestionAnswer {
  choice: 'move' | 'keep' | 'delete';
  destination?: string;
  alwaysDoThis?: boolean;
  pattern?: string;
}

interface QuestionRow {
  id: string;
  run_id: string;
  file_path: string;
  prompt: string;
  options_json: string;
  status: string;
  created_at: string;
}

interface LearnedRuleRow {
  id: string;
  pattern: string;
  destination: string;
  source: string;
  created_at: string;
}

/**
 * SQLite-backed blocking question queue and learned-rules store for Phase 2 (Organize).
 */
export class QuestionQueue {
  private readonly store: SpotlessDb;

  constructor(store: SpotlessDb) {
    this.store = store;
  }

  public enqueue(q: Omit<PendingQuestion, 'status' | 'createdAt'>): PendingQuestion {
    const createdAt = new Date().toISOString();
    this.store.db
      .prepare(
        `INSERT INTO questions (id, run_id, file_path, prompt, options_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(q.id, q.runId, q.filePath, q.prompt, JSON.stringify(q.options), createdAt);

    return { ...q, status: 'pending', createdAt };
  }

  public listPending(runId?: string): PendingQuestion[] {
    const rows = (
      runId
        ? this.store.db
            .prepare("SELECT * FROM questions WHERE status = 'pending' AND run_id = ? ORDER BY created_at ASC")
            .all(runId)
        : this.store.db
            .prepare("SELECT * FROM questions WHERE status = 'pending' ORDER BY created_at ASC")
            .all()
    ) as unknown as QuestionRow[];

    return rows.map((r) => ({
      id: r.id,
      runId: r.run_id,
      filePath: r.file_path,
      prompt: r.prompt,
      options: JSON.parse(r.options_json) as string[],
      status: r.status as 'pending' | 'answered',
      createdAt: r.created_at,
    }));
  }

  public answer(questionId: string, ans: QuestionAnswer): void {
    const now = new Date().toISOString();
    this.store.db
      .prepare(
        `UPDATE questions SET answer_json = ?, status = 'answered', answered_at = ? WHERE id = ?`
      )
      .run(JSON.stringify(ans), now, questionId);

    if (ans.alwaysDoThis && ans.destination && ans.pattern) {
      this.addLearnedRule(ans.pattern, ans.destination, 'user');
    }
  }

  public addLearnedRule(pattern: string, destination: string, source = 'user'): void {
    const id = `lr-${crypto.randomUUID()}`;
    this.store.db
      .prepare(
        `INSERT INTO learned_rules (id, pattern, destination, source, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, pattern, destination, source, new Date().toISOString());
  }

  public listLearnedRules(): LearnedRuleSummary[] {
    const rows = this.store.db
      .prepare('SELECT * FROM learned_rules ORDER BY created_at DESC')
      .all() as unknown as LearnedRuleRow[];
    return rows.map((r) => ({ pattern: r.pattern, destination: r.destination }));
  }
}
