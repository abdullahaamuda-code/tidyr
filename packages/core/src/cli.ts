#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from './audit-log.js';
import { Executor } from './executor.js';
import { buildPurgePlan } from './planner.js';
import { loadProtectedConfig } from './rule-loader.js';
import { SafetyGate } from './safety-gate.js';
import { runAllScanners } from './scanners/index.js';
import type { RiskTier } from './schemas.js';
import { SpotlessDb } from './sqlite-store.js';
import { UndoJournal } from './undo-journal.js';

function parseArgs(argv: string[]): {
  command: string;
  json: boolean;
  dryRun: boolean;
  projectsRoot: string;
} {
  const args = argv.slice(2);
  const command = args[0] ?? 'scan';
  const json = args.includes('--json');
  const dryRun = args.includes('--dry-run');
  const projIdx = args.indexOf('--projects');
  const projectsRoot =
    projIdx !== -1 && args[projIdx + 1]
      ? (args[projIdx + 1] as string)
      : path.join(os.homedir(), 'Projects');
  return { command, json, dryRun, projectsRoot };
}

async function main(): Promise<void> {
  const { command, json, dryRun, projectsRoot } = parseArgs(process.argv);
  if (command !== 'scan' && command !== 'purge') {
    console.error(
      `Unknown command: ${command}. Usage: spotless scan [--json] | spotless purge --dry-run [--json]`
    );
    process.exitCode = 1;
    return;
  }

  const rulesDir = path.resolve(import.meta.dirname, '../../rules/rules');
  const downloadsDir = path.join(os.homedir(), 'Downloads');

  const findings = await runAllScanners({
    rulesDir,
    projectsRoot,
    leftoverRoots: [downloadsDir],
  });

  if (command === 'purge') {
    if (!dryRun) {
      console.error('Refusing live purge from CLI without --dry-run; use the desktop UI.');
      process.exitCode = 1;
      return;
    }
    const protectedConfig = await loadProtectedConfig(rulesDir);
    const safetyGate = new SafetyGate({ protectedConfig });
    const appDataLocal =
      process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local');
    const store = new SpotlessDb(':memory:');
    const auditLog = new AuditLog(path.join(appDataLocal, 'Spotless', 'logs', 'cli-dryrun.jsonl'));
    const undoJournal = new UndoJournal(store);
    const executor = new Executor({ safetyGate, auditLog, undoJournal });

    const plan = buildPurgePlan(findings);
    const summary = await executor.execute(plan, { dryRun: true });
    store.close();

    if (json) {
      process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    } else {
      console.log(
        `Dry-run plan ${summary.planId}: ${String(summary.results.length)} actions, ${(
          summary.totalBytesPlanned /
          1024 ** 3
        ).toFixed(2)} GB reclaimable (SAFE + REGEN).`
      );
    }
    return;
  }

  const byTier: Record<RiskTier, number> = {
    SAFE: 0,
    REGEN: 0,
    REVIEW: 0,
    DANGER: 0,
    NEVER: 0,
  };
  let totalBytes = 0;

  for (const f of findings) {
    totalBytes += f.sizeBytes;
    byTier[f.tier] += f.sizeBytes;
  }

  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          totalBytes,
          totalGB: Number((totalBytes / 1024 ** 3).toFixed(2)),
          byTierBytes: byTier,
          count: findings.length,
          findings,
        },
        null,
        2
      ) + '\n'
    );
  } else {
    console.log(
      `Found ${String(findings.length)} items (${(totalBytes / 1024 ** 3).toFixed(2)} GB total)`
    );
  }
}

void main();
