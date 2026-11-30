import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AuditLog } from './audit-log.js';
import type { SafetyGate } from './safety-gate.js';
import { measurePath } from './scanners/types.js';
import type { Action, Plan } from './schemas.js';
import type { UndoJournal } from './undo-journal.js';

export interface ExecutorOptions {
  safetyGate: SafetyGate;
  auditLog: AuditLog;
  undoJournal: UndoJournal;
  quarantineRoot?: string;
  commandRunner?: (action: Action) => Promise<void>;
  onProgress?: (event: ActionResult) => void;
}

export interface ActionResult {
  actionId: string;
  type: Action['type'];
  targetPath: string;
  status: 'running' | 'dry-run' | 'success' | 'skipped' | 'error';
  bytesFreed: number;
  currentIndex?: number;
  totalActions?: number;
  bytesFreedSoFar?: number;
  lockedSkippedCount?: number;
  needsAdmin?: boolean;
  quarantinePath?: string;
  reason?: string;
}

export interface ExecutionSummary {
  planId: string;
  dryRun: boolean;
  totalBytesPlanned: number;
  totalBytesFreed: number;
  freeBytesBefore?: number;
  freeBytesAfter?: number;
  succeeded: number;
  skipped: number;
  failed: number;
  results: ActionResult[];
}

const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

async function hashFileSha256(filePath: string): Promise<string | undefined> {
  try {
    const st = await fs.lstat(filePath);
    if (!st.isFile()) return undefined;
    const data = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  } catch {
    return undefined;
  }
}

async function moveSafe(src: string, dest: string): Promise<void> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') {
      throw err;
    }
    await fs.cp(src, dest, { recursive: true, preserveTimestamps: true });
    await fs.rm(src, { recursive: true, force: false });
  }
}

async function getDriveFreeBytes(samplePath: string): Promise<number | undefined> {
  try {
    const root = path.win32.parse(samplePath).root || samplePath;
    const stats = await fs.statfs(root);
    return stats.bfree * stats.bsize;
  } catch {
    return undefined;
  }
}

/**
 * Executes an approved `Plan` with dry-run support, SafetyGate verification,
 * quarantine/undo journaling, locked-file skipping, and JSONL audit logging.
 */
export class Executor {
  private readonly safetyGate: SafetyGate;
  private readonly auditLog: AuditLog;
  private readonly undoJournal: UndoJournal;
  private readonly quarantineRoot: string;
  private readonly commandRunner: ((action: Action) => Promise<void>) | undefined;
  private readonly onProgress: ((event: ActionResult) => void) | undefined;

  constructor(options: ExecutorOptions) {
    this.safetyGate = options.safetyGate;
    this.auditLog = options.auditLog;
    this.undoJournal = options.undoJournal;
    this.quarantineRoot =
      options.quarantineRoot ??
      path.join(
        process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local'),
        'Spotless',
        'quarantine'
      );
    this.commandRunner = options.commandRunner;
    this.onProgress = options.onProgress;
  }

  public async execute(
    plan: Plan,
    options: { dryRun?: boolean } = {}
  ): Promise<ExecutionSummary> {
    const dryRun = options.dryRun ?? true;

    this.safetyGate.validatePlan(plan, { requireApproved: !dryRun });

    const firstTarget = plan.actions.find((a) => a.type !== 'run-command')?.targetPath;
    const freeBytesBefore =
      !dryRun && firstTarget ? await getDriveFreeBytes(firstTarget) : undefined;

    await this.auditLog.append({
      timestamp: new Date().toISOString(),
      runId: plan.id,
      event: dryRun ? 'plan.dry_run.started' : 'plan.execution.started',
      status: 'info',
      details: { actionCount: plan.actions.length, planHash: plan.planHash },
    });

    const results: ActionResult[] = [];
    const totalActions = plan.actions.length;
    let totalBytesPlanned = 0;
    let totalBytesFreed = 0;
    let succeeded = 0;
    let skipped = 0;
    let failed = 0;

    for (let idx = 0; idx < totalActions; idx++) {
      const action = plan.actions[idx] as Action;
      const currentIndex = idx + 1;
      totalBytesPlanned += action.sizeBytes;

      if (dryRun) {
        const res: ActionResult = {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'dry-run',
          bytesFreed: action.sizeBytes,
          currentIndex,
          totalActions,
          bytesFreedSoFar: totalBytesPlanned,
          reason: action.reason,
        };
        results.push(res);
        this.onProgress?.(res);
        continue;
      }

      this.onProgress?.({
        actionId: action.id,
        type: action.type,
        targetPath: action.targetPath,
        status: 'running',
        bytesFreed: 0,
        currentIndex,
        totalActions,
        bytesFreedSoFar: totalBytesFreed,
        reason: action.reason,
      });

      const res = await this.executeSingle(plan.id, action);
      if (res.status === 'success') {
        succeeded++;
        totalBytesFreed += res.bytesFreed;
      } else if (res.status === 'skipped') {
        skipped++;
      } else if (res.status === 'error') {
        failed++;
      }

      const enriched: ActionResult = {
        ...res,
        currentIndex,
        totalActions,
        bytesFreedSoFar: totalBytesFreed,
      };
      results.push(enriched);
      this.onProgress?.(enriched);
    }

    const freeBytesAfter =
      !dryRun && firstTarget ? await getDriveFreeBytes(firstTarget) : undefined;

    await this.auditLog.append({
      timestamp: new Date().toISOString(),
      runId: plan.id,
      event: dryRun ? 'plan.dry_run.completed' : 'plan.execution.completed',
      status: 'info',
      details: {
        totalBytesPlanned,
        totalBytesFreed,
        freeBytesBefore,
        freeBytesAfter,
        succeeded,
        skipped,
        failed,
      },
    });

    return {
      planId: plan.id,
      dryRun,
      totalBytesPlanned,
      totalBytesFreed,
      ...(freeBytesBefore !== undefined ? { freeBytesBefore } : {}),
      ...(freeBytesAfter !== undefined ? { freeBytesAfter } : {}),
      succeeded,
      skipped,
      failed,
      results,
    };
  }

  private async executeSingle(runId: string, action: Action): Promise<ActionResult> {
    try {
      this.safetyGate.validateAction(action);

      if (action.type === 'run-command') {
        if (!this.commandRunner) {
          await this.auditLog.append({
            timestamp: new Date().toISOString(),
            runId,
            actionId: action.id,
            event: 'action.skipped',
            status: 'skipped',
            targetPath: action.targetPath,
            details: { reason: 'No command runner configured' },
          });
          return {
            actionId: action.id,
            type: action.type,
            targetPath: action.targetPath,
            status: 'skipped',
            bytesFreed: 0,
            reason: 'No command runner configured',
          };
        }
        await this.commandRunner(action);
        await this.auditLog.append({
          timestamp: new Date().toISOString(),
          runId,
          actionId: action.id,
          event: 'action.executed',
          status: 'success',
          targetPath: action.targetPath,
          details: { command: action.command },
        });
        return {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'success',
          bytesFreed: action.sizeBytes,
        };
      }

      if (action.type === 'quarantine') {
        const quarantineId = crypto.randomUUID();
        const baseName = path.basename(action.targetPath);
        const dest = path.join(this.quarantineRoot, runId, quarantineId, baseName);
        const sha256 = await hashFileSha256(action.targetPath);

        this.undoJournal.record({
          id: quarantineId,
          runId,
          actionType: 'quarantine',
          originalPath: action.targetPath,
          newPath: dest,
          quarantineId,
          ...(sha256 ? { sha256 } : {}),
          sizeBytes: action.sizeBytes,
          createdAt: new Date().toISOString(),
        });

        await moveSafe(action.targetPath, dest);
        await this.auditLog.append({
          timestamp: new Date().toISOString(),
          runId,
          actionId: action.id,
          event: 'action.quarantined',
          status: 'success',
          targetPath: action.targetPath,
          details: { quarantinePath: dest, sizeBytes: action.sizeBytes },
        });

        return {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'success',
          bytesFreed: action.sizeBytes,
          quarantinePath: dest,
        };
      }

      if (action.type === 'move') {
        if (!action.destinationPath) {
          throw new Error('Move action requires destinationPath');
        }
        const sha256 = await hashFileSha256(action.targetPath);
        const undoId = crypto.randomUUID();

        this.undoJournal.record({
          id: undoId,
          runId,
          actionType: 'move',
          originalPath: action.targetPath,
          newPath: action.destinationPath,
          ...(sha256 ? { sha256 } : {}),
          sizeBytes: action.sizeBytes,
          createdAt: new Date().toISOString(),
        });

        await moveSafe(action.targetPath, action.destinationPath);
        await this.auditLog.append({
          timestamp: new Date().toISOString(),
          runId,
          actionId: action.id,
          event: 'action.moved',
          status: 'success',
          targetPath: action.targetPath,
          details: { destinationPath: action.destinationPath },
        });

        return {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'success',
          bytesFreed: 0,
        };
      }

      // action.type === 'delete'
      const deleteOutcome = await this.deletePathWithLockedFallback(
        action.targetPath,
        action.sizeBytes
      );

      if (deleteOutcome.bytesFreed === 0 && deleteOutcome.lockedCount > 0) {
        const needsAdmin = action.requiresAdmin;
        const reason = needsAdmin
          ? 'Needs Administrator rights'
          : 'In use by an open app';
        await this.auditLog.append({
          timestamp: new Date().toISOString(),
          runId,
          actionId: action.id,
          event: 'action.skipped',
          status: 'skipped',
          targetPath: action.targetPath,
          details: { lockedCount: deleteOutcome.lockedCount, reason },
        });
        return {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'skipped',
          bytesFreed: 0,
          lockedSkippedCount: deleteOutcome.lockedCount,
          needsAdmin,
          reason,
        };
      }

      await this.auditLog.append({
        timestamp: new Date().toISOString(),
        runId,
        actionId: action.id,
        event: 'action.deleted',
        status: 'success',
        targetPath: action.targetPath,
        details: {
          sizeBytes: deleteOutcome.bytesFreed,
          lockedSkippedCount: deleteOutcome.lockedCount,
        },
      });

      return {
        actionId: action.id,
        type: action.type,
        targetPath: action.targetPath,
        status: 'success',
        bytesFreed: deleteOutcome.bytesFreed,
        ...(deleteOutcome.lockedCount > 0
          ? { lockedSkippedCount: deleteOutcome.lockedCount }
          : {}),
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      const message = err instanceof Error ? err.message : String(err);

      if (LOCKED_CODES.has(code) || code === 'ENOENT') {
        const reason =
          code === 'ENOENT' ? 'File no longer exists' : `File is locked or in use (${code})`;
        await this.auditLog.append({
          timestamp: new Date().toISOString(),
          runId,
          actionId: action.id,
          event: 'action.skipped',
          status: 'skipped',
          targetPath: action.targetPath,
          details: { code, reason },
        });
        return {
          actionId: action.id,
          type: action.type,
          targetPath: action.targetPath,
          status: 'skipped',
          bytesFreed: 0,
          reason,
        };
      }

      await this.auditLog.append({
        timestamp: new Date().toISOString(),
        runId,
        actionId: action.id,
        event: 'action.error',
        status: 'error',
        targetPath: action.targetPath,
        details: { message },
      });
      return {
        actionId: action.id,
        type: action.type,
        targetPath: action.targetPath,
        status: 'error',
        bytesFreed: 0,
        reason: message,
      };
    }
  }

  /**
   * Restores all non-undone entries for a given `runId` back to their original paths.
   */
  public async undoRun(runId: string): Promise<{ restored: number; skipped: number }> {
    const entries = this.undoJournal.listByRun(runId).filter((e) => !e.undoneAt);
    let restored = 0;
    let skipped = 0;

    for (const entry of entries) {
      if (!entry.newPath) {
        skipped++;
        continue;
      }

      try {
        await fs.lstat(entry.newPath);
      } catch {
        skipped++;
        continue;
      }

      try {
        await fs.lstat(entry.originalPath);
        // Do not overwrite an existing file at originalPath
        skipped++;
        continue;
      } catch {
        // Expected: originalPath is free
      }

      await moveSafe(entry.newPath, entry.originalPath);
      const nowIso = new Date().toISOString();
      this.undoJournal.markUndone(entry.id, nowIso);
      await this.auditLog.append({
        timestamp: nowIso,
        runId,
        event: 'undo.restored',
        status: 'success',
        targetPath: entry.originalPath,
        details: { fromPath: entry.newPath, undoId: entry.id },
      });
      restored++;
    }

    return { restored, skipped };
  }

  private async deletePathWithLockedFallback(
    targetPath: string,
    plannedBytes: number
  ): Promise<{ bytesFreed: number; lockedCount: number }> {
    try {
      await fs.rm(targetPath, { recursive: true, force: false });
      return { bytesFreed: plannedBytes, lockedCount: 0 };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (!LOCKED_CODES.has(code)) {
        throw err;
      }

      const st = await fs.lstat(targetPath).catch(() => null);
      if (!st) {
        // fs.rm removed everything except the root itself before failing
        return { bytesFreed: plannedBytes, lockedCount: 0 };
      }
      if (!st.isDirectory()) {
        return { bytesFreed: 0, lockedCount: 1 };
      }

      let lockedCount = 0;

      const walkDelete = async (dirPath: string): Promise<void> => {
        const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => null);
        if (!entries) {
          lockedCount++;
          return;
        }
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          const childPath = path.join(dirPath, entry.name);
          try {
            await fs.rm(childPath, { recursive: true, force: false });
          } catch (subErr) {
            const subCode = (subErr as NodeJS.ErrnoException).code ?? '';
            if (subCode === 'ENOENT') continue;
            if (entry.isDirectory() && LOCKED_CODES.has(subCode)) {
              await walkDelete(childPath);
              await fs.rmdir(childPath).catch(() => undefined);
            } else {
              lockedCount++;
            }
          }
        }
      };

      await walkDelete(targetPath);

      // Real freed bytes = what was planned minus what is still on disk afterwards
      const after = await measurePath(targetPath);
      const remaining = after?.sizeBytes ?? 0;
      return { bytesFreed: Math.max(0, plannedBytes - remaining), lockedCount };
    }
  }
}
