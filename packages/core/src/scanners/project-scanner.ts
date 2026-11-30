import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { RegenCostSchema, RiskTierSchema, type Finding } from '../schemas.js';
import { makeFindingId, measurePath, type ScanContext, type Scanner } from './types.js';

const execFileAsync = promisify(execFile);

const ProjectJunkDirSchema = z.object({
  dir: z.string().min(1),
  tier: RiskTierSchema,
  reason: z.string().min(1),
  regenCost: RegenCostSchema,
  minStaleDays: z.number().nonnegative().optional(),
  requireGitignored: z.boolean().optional(),
});

const ProjectStackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  markers: z.array(z.string().min(1)),
  junkDirs: z.array(ProjectJunkDirSchema),
});

const ProjectsRulePackSchema = z.object({
  stacks: z.array(ProjectStackSchema),
});

export interface GitRepoState {
  hasGit: boolean;
  isDirty: boolean;
  dirtyCount: number;
  unpushedCount: number;
}

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 5000,
      windowsHide: true,
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

export async function inspectGitState(projectDir: string): Promise<GitRepoState> {
  try {
    await fs.lstat(path.join(projectDir, '.git'));
  } catch {
    return { hasGit: false, isDirty: false, dirtyCount: 0, unpushedCount: 0 };
  }

  const status = await runGit(projectDir, ['status', '--porcelain']);
  const dirtyLines = status ? status.split(/\r?\n/).filter(Boolean) : [];
  const unpushed = await runGit(projectDir, ['log', '@{u}..', '--oneline']);
  const unpushedLines = unpushed ? unpushed.split(/\r?\n/).filter(Boolean) : [];

  return {
    hasGit: true,
    isDirty: dirtyLines.length > 0,
    dirtyCount: dirtyLines.length,
    unpushedCount: unpushedLines.length,
  };
}

async function isGitIgnored(projectDir: string, relPath: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['check-ignore', '-q', relPath], {
      cwd: projectDir,
      timeout: 3000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

async function matchesMarker(projectDir: string, marker: string, topEntries: string[]): Promise<boolean> {
  if (marker.includes('/') || marker.includes('\\')) {
    try {
      await fs.lstat(path.join(projectDir, marker));
      return true;
    } catch {
      return false;
    }
  }
  if (marker.startsWith('*.')) {
    const ext = marker.slice(1).toLowerCase();
    return topEntries.some((e) => e.toLowerCase().endsWith(ext));
  }
  return topEntries.includes(marker);
}

/**
 * Recursively scans `ctx.projectsRoot` (depth 0..4), detects project stacks,
 * inspects git state, and emits regenerable/reviewable build/dependency findings.
 */
export class ProjectScanner implements Scanner {
  public readonly id = 'project';

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    if (!ctx.projectsRoot) return;

    const rawPack = await fs.readFile(path.join(ctx.rulesDir, 'projects.json'), 'utf8');
    const { stacks } = ProjectsRulePackSchema.parse(JSON.parse(rawPack) as unknown);

    const nowMs = ctx.nowMs ?? Date.now();
    let filesSeen = 0;
    const emittedTargets = new Set<string>();
    const skipDescentNames = new Set([
      '.git',
      'node_modules',
      '.venv',
      'venv',
      '__pycache__',
      '.pytest_cache',
      'target',
      'dist',
      'build',
      '.next',
      '.nuxt',
      '.turbo',
      '.gradle',
      '.dart_tool',
      'vendor',
    ]);

    const queue: Array<{ dir: string; depth: number }> = [{ dir: ctx.projectsRoot, depth: 0 }];

    while (queue.length > 0) {
      if (ctx.signal?.aborted) return;
      const current = queue.shift();
      if (!current) break;

      const projectDir = current.dir;
      const entries = await fs.readdir(projectDir, { withFileTypes: true }).catch(() => null);
      if (!entries) continue;

      const topEntries = entries.map((e) => e.name);
      const projectStat = await fs.lstat(projectDir).catch(() => null);
      if (!projectStat) continue;

      const projectAgeDays = (nowMs - projectStat.mtimeMs) / (1000 * 60 * 60 * 24);
      const matchedStacks = [];
      for (const stack of stacks) {
        let matched = false;
        for (const marker of stack.markers) {
          if (await matchesMarker(projectDir, marker, topEntries)) {
            matched = true;
            break;
          }
        }
        if (matched) matchedStacks.push(stack);
      }

      const matchedJunkNames = new Set<string>();
      if (matchedStacks.length > 0) {
        const gitState = await inspectGitState(projectDir);
        const projectName = path.basename(projectDir);

        for (const stack of matchedStacks) {
          for (const junk of stack.junkDirs) {
            if (ctx.signal?.aborted) return;
            const normRel = junk.dir.replace(/\//g, '\\');
            const targetPath = path.join(projectDir, normRel);
            const targetKey = targetPath.toLowerCase();
            if (emittedTargets.has(targetKey)) continue;

            matchedJunkNames.add(normRel.split('\\')[0]?.toLowerCase() ?? '');
            ctx.onProgress?.({
              scannerId: this.id,
              currentPath: targetPath,
              filesSeen,
            });

            const stats = await measurePath(targetPath, {
              ...(ctx.signal ? { signal: ctx.signal } : {}),
              onFile: () => {
                filesSeen++;
              },
            });
            if (!stats || stats.sizeBytes <= 0) continue;

            if (junk.requireGitignored && gitState.hasGit) {
              const ignored = await isGitIgnored(projectDir, normRel);
              if (!ignored) continue;
            }

            const isActiveSkip =
              junk.minStaleDays !== undefined && projectAgeDays < junk.minStaleDays;

            emittedTargets.add(targetKey);
            const ruleId = `project-${stack.id}-${normRel.replace(/[\\/]/g, '-')}`;

            yield {
              id: makeFindingId(ruleId, targetPath),
              path: targetPath,
              sizeBytes: stats.sizeBytes,
              kind: 'directory',
              category: 'project',
              ruleId,
              tier: isActiveSkip ? 'REVIEW' : junk.tier,
              reason: isActiveSkip
                ? `${junk.reason} (Project modified ${String(Math.floor(projectAgeDays))}d ago — active project)`
                : junk.reason,
              regenCost: junk.regenCost,
              requiresAdmin: false,
              preChecks: [],
              lastModified: new Date(stats.latestMtimeMs).toISOString(),
              meta: {
                projectName,
                stack: stack.id,
                fileCount: stats.fileCount,
                projectAgeDays: Math.floor(projectAgeDays),
                activeProject: isActiveSkip,
                gitState,
              },
            };
          }
        }
      }

      if (current.depth < 4) {
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
          const lower = entry.name.toLowerCase();
          if (skipDescentNames.has(lower) || matchedJunkNames.has(lower)) continue;
          queue.push({ dir: path.join(projectDir, entry.name), depth: current.depth + 1 });
        }
      }
    }
  }
}
