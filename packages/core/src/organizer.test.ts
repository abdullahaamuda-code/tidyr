import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog } from './audit-log.js';
import { Executor } from './executor.js';
import { Organizer } from './organizer.js';
import { approvePlan } from './planner.js';
import { QuestionQueue } from './question-queue.js';
import { loadProtectedConfig } from './rule-loader.js';
import { SafetyGate } from './safety-gate.js';
import { SpotlessDb } from './sqlite-store.js';
import { UndoJournal } from './undo-journal.js';

const RULES_DIR = path.resolve(import.meta.dirname, '../../rules/rules');

describe('M5 Organizer and QuestionQueue', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('organizes a 200-file Downloads fixture with >90% rule accuracy, blocks on questions, and supports undo + learned rules', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-org-'));
    tempDirs.push(root);

    const downloads = path.join(root, 'Downloads');
    await fs.mkdir(downloads, { recursive: true });
    for (const dir of ['Documents', 'Pictures', 'Videos', 'Music', 'Archive']) {
      await fs.mkdir(path.join(root, dir), { recursive: true });
    }

    // Seed 190 deterministic files + 10 ambiguous .xyz files + 1 protected .jks
    const exts = ['.pdf', '.png', '.mp4', '.mp3', '.zip', '.exe', '.apk', '.docx', '.txt', '.csv'];
    for (let i = 0; i < 190; i++) {
      const ext = exts[i % exts.length] ?? '.pdf';
      await fs.writeFile(path.join(downloads, `item_${String(i)}${ext}`), `data-${String(i)}`);
    }
    for (let i = 0; i < 10; i++) {
      await fs.writeFile(path.join(downloads, `unknown_${String(i)}.xyz`), 'ambiguous');
    }
    await fs.writeFile(path.join(downloads, 'app-release.jks'), 'secret-keystore');

    // Also seed a collision in Documents\PDFs
    await fs.mkdir(path.join(root, 'Documents', 'PDFs'), { recursive: true });
    await fs.writeFile(path.join(root, 'Documents', 'PDFs', 'item_0.pdf'), 'existing');

    const protectedConfig = await loadProtectedConfig(RULES_DIR);
    const safetyGate = new SafetyGate({ protectedConfig });
    const store = new SpotlessDb(':memory:');
    const questionQueue = new QuestionQueue(store);
    const auditLog = new AuditLog(path.join(root, 'logs', 'audit.jsonl'));
    const undoJournal = new UndoJournal(store);

    const organizer = new Organizer({ safetyGate, questionQueue });
    const res = await organizer.planOrganize({
      sourceDir: downloads,
      userRoot: root,
      rulesDir: RULES_DIR,
      localOnly: true,
    });

    // 190/200 = 95% auto-classified; 10 ambiguous became blocking questions; .jks skipped
    expect(res.proposals.length).toBe(190);
    expect(res.questions.length).toBe(10);
    expect(res.plan.actions.length).toBe(190);

    // Collision-safe destination for item_0.pdf
    const item0 = res.proposals.find((p) => p.fileName === 'item_0.pdf');
    expect(item0?.destinationPath).toMatch(/item_0 \(2\)\.pdf$/);

    // Execute approved Organize plan
    const executor = new Executor({ safetyGate, auditLog, undoJournal });
    const summary = await executor.execute(approvePlan(res.plan), { dryRun: false });
    expect(summary.succeeded).toBe(190);

    // Questioned files and protected .jks remain untouched in Downloads
    const remaining = await fs.readdir(downloads);
    expect(remaining.length).toBe(11);
    expect(remaining).toContain('app-release.jks');
    expect(remaining).toContain('unknown_0.xyz');

    // Answer question with Always do this -> creates learned rule for *.xyz
    const q0 = res.questions[0];
    expect(q0).toBeDefined();
    if (q0) {
      questionQueue.answer(q0.id, {
        choice: 'move',
        destination: 'Documents',
        alwaysDoThis: true,
        pattern: '*.xyz',
      });
    }
    expect(questionQueue.listLearnedRules()).toHaveLength(1);

    // Re-plan: remaining 10 .xyz files now auto-match the learned rule!
    const res2 = await organizer.planOrganize({
      sourceDir: downloads,
      userRoot: root,
      rulesDir: RULES_DIR,
      localOnly: true,
    });
    expect(res2.proposals.length).toBe(10);
    expect(res2.questions.length).toBe(0);

    // Undo restores all 190 moved files back to Downloads
    const undoRes = await executor.undoRun(res.plan.id);
    expect(undoRes.restored).toBe(190);
    store.close();
  }, 20000);
});
