import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog } from './audit-log.js';
import { ElevatedHelper, signPlanToken } from './elevated-helper.js';
import { Executor } from './executor.js';
import { approvePlan, buildPurgePlan } from './planner.js';
import { loadProtectedConfig } from './rule-loader.js';
import { SafetyGate, SafetyViolationError } from './safety-gate.js';
import type { Finding } from './schemas.js';
import { SpotlessDb } from './sqlite-store.js';
import { UndoJournal } from './undo-journal.js';

const RULES_DIR = path.resolve(import.meta.dirname, '../../rules/rules');

describe('M3 Planner, Executor, Undo, and ElevatedHelper', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('dry-runs without deleting, then purges SAFE caches, quarantines REVIEW/user files, and undoes byte-for-byte', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-exec-'));
    tempDirs.push(root);

    const cacheDir = path.join(root, 'Temp', 'old-cache');
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(path.join(cacheDir, 'a.bin'), Buffer.alloc(2048, 7));

    const userFile = path.join(root, 'Downloads', 'maybe-needed.zip');
    await fs.mkdir(path.dirname(userFile), { recursive: true });
    const originalPayload = crypto.randomBytes(4096);
    await fs.writeFile(userFile, originalPayload);

    const missingFile = path.join(root, 'Temp', 'vanished.tmp');

    const findings: Finding[] = [
      {
        id: 'f-safe',
        path: cacheDir,
        sizeBytes: 2048,
        kind: 'directory',
        category: 'system',
        ruleId: 'sys-user-temp',
        tier: 'SAFE',
        reason: 'Old temp cache',
        regenCost: 'none',
        requiresAdmin: false,
        preChecks: [],
        lastModified: new Date().toISOString(),
        meta: {},
      },
      {
        id: 'f-review',
        path: userFile,
        sizeBytes: 4096,
        kind: 'file',
        category: 'leftover',
        ruleId: 'leftover-zero-byte',
        tier: 'REVIEW',
        reason: 'User archive in Downloads',
        regenCost: 'none',
        requiresAdmin: false,
        preChecks: [],
        lastModified: new Date().toISOString(),
        meta: {},
      },
      {
        id: 'f-missing',
        path: missingFile,
        sizeBytes: 512,
        kind: 'file',
        category: 'system',
        ruleId: 'sys-user-temp',
        tier: 'SAFE',
        reason: 'Vanished file',
        regenCost: 'none',
        requiresAdmin: false,
        preChecks: [],
        lastModified: new Date().toISOString(),
        meta: {},
      },
    ];

    const protectedConfig = await loadProtectedConfig(RULES_DIR);
    const safetyGate = new SafetyGate({ protectedConfig });
    const store = new SpotlessDb(':memory:');
    const auditLog = new AuditLog(path.join(root, 'logs', 'audit.jsonl'));
    const undoJournal = new UndoJournal(store);
    const quarantineRoot = path.join(root, 'quarantine');

    const executor = new Executor({
      safetyGate,
      auditLog,
      undoJournal,
      quarantineRoot,
    });

    const plan = buildPurgePlan(findings, {
      selectedIds: new Set(['f-safe', 'f-review', 'f-missing']),
      explicitlyApprovedIds: new Set(['f-review']),
    });

    // 1. Dry-run does not touch files
    const drySummary = await executor.execute(plan, { dryRun: true });
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.totalBytesPlanned).toBe(2048 + 4096 + 512);
    await expect(fs.lstat(cacheDir)).resolves.toBeDefined();
    await expect(fs.lstat(userFile)).resolves.toBeDefined();

    // 2. Unapproved plan throws on live execute
    await expect(executor.execute(plan, { dryRun: false })).rejects.toThrow(
      SafetyViolationError
    );

    // 3. Approved plan executes live
    const approvedPlan = approvePlan(plan);
    const liveSummary = await executor.execute(approvedPlan, { dryRun: false });
    expect(liveSummary.succeeded).toBe(2);
    expect(liveSummary.skipped).toBe(1);
    expect(liveSummary.totalBytesFreed).toBe(2048 + 4096);
    expect(liveSummary.freeBytesBefore).toBeGreaterThan(0);
    expect(liveSummary.freeBytesAfter).toBeGreaterThan(0);

    // Cache deleted, userFile quarantined
    await expect(fs.lstat(cacheDir)).rejects.toThrow();
    await expect(fs.lstat(userFile)).rejects.toThrow();

    // 4. Undo restores quarantined userFile byte-for-byte
    const undoRes = await executor.undoRun(approvedPlan.id);
    expect(undoRes.restored).toBe(1);
    const restoredBytes = await fs.readFile(userFile);
    expect(restoredBytes.equals(originalPayload)).toBe(true);

    const logs = await auditLog.readAll();
    expect(logs.some((l) => l.event === 'undo.restored')).toBe(true);
    store.close();
  });

  it('ElevatedHelper verifies signed tokens, runs allow-listed commands, and restarts services in finally', async () => {
    const protectedConfig = await loadProtectedConfig(RULES_DIR);
    const safetyGate = new SafetyGate({ protectedConfig });
    const executed: string[] = [];

    const helper = new ElevatedHelper({
      safetyGate,
      secret: 'test-secret',
      execFn: (file, args) => {
        executed.push(`${file} ${args.join(' ')}`);
        return Promise.resolve({ stdout: 'ok', stderr: '' });
      },
    });

    const plan = approvePlan(
      buildPurgePlan([
        {
          id: 'cmd-1',
          path: 'C:\\$Recycle.Bin',
          sizeBytes: 100,
          kind: 'command',
          category: 'system',
          ruleId: 'sys-recycle-bin',
          tier: 'SAFE',
          reason: 'Empty Recycle Bin',
          regenCost: 'none',
          requiresAdmin: false,
          preChecks: [],
          lastModified: new Date().toISOString(),
          meta: { command: 'cleanmgr-recycle-bin' },
        },
      ])
    );

    const token = signPlanToken(plan, 'test-secret');
    expect(() => {
      helper.verifyAndValidatePlan(plan, token);
    }).not.toThrow();
    expect(() => {
      helper.verifyAndValidatePlan(plan, 'bad-token');
    }).toThrow();

    const cmdAction = plan.actions[0];
    expect(cmdAction).toBeDefined();
    if (cmdAction) {
      await helper.runCommandAction(cmdAction);
      expect(executed[0]).toContain('powershell.exe');
    }

    // Service stop/start always restarts in finally even on error
    await expect(
      helper.withStoppedServices(['wuauserv', 'bits'], () => {
        return Promise.reject(new Error('boom'));
      })
    ).rejects.toThrow('boom');

    expect(executed).toContain('net.exe stop wuauserv');
    expect(executed).toContain('net.exe stop bits');
    expect(executed).toContain('net.exe start bits');
    expect(executed).toContain('net.exe start wuauserv');
  });
});
