import fs from 'node:fs/promises';
import path from 'node:path';
import type { Finding, JunkRule } from '../schemas.js';

export interface ScanContext {
  rulesDir: string;
  projectsRoot?: string;
  leftoverRoots?: string[];
  env?: Record<string, string | undefined>;
  runningProcesses?: Set<string>;
  nowMs?: number;
  signal?: AbortSignal;
  onProgress?: (info: { scannerId: string; currentPath: string; filesSeen: number }) => void;
}

export interface Scanner {
  readonly id: string;
  scan(ctx: ScanContext): AsyncIterable<Finding>;
}

export interface PathStats {
  sizeBytes: number;
  fileCount: number;
  latestMtimeMs: number;
  kind: 'file' | 'directory';
}

/**
 * Measures size, file count, and latest mtime of a file or directory using `fs.opendir`.
 * Skips symlinks/junctions and deduplicates hardlinks by `(dev, ino)`.
 */
export async function measurePath(
  targetPath: string,
  options: {
    signal?: AbortSignal;
    onFile?: (filePath: string) => void;
  } = {}
): Promise<PathStats | null> {
  let rootStat;
  try {
    rootStat = await fs.lstat(targetPath);
  } catch {
    return null;
  }

  if (rootStat.isSymbolicLink()) return null;

  if (rootStat.isFile()) {
    options.onFile?.(targetPath);
    return {
      sizeBytes: rootStat.size,
      fileCount: 1,
      latestMtimeMs: rootStat.mtimeMs,
      kind: 'file',
    };
  }

  if (!rootStat.isDirectory()) return null;

  let sizeBytes = 0;
  let fileCount = 0;
  let latestMtimeMs = rootStat.mtimeMs;
  const seenInodes = new Set<string>();

  async function walk(dirPath: string): Promise<void> {
    if (options.signal?.aborted) return;
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    const subdirs: string[] = [];
    const files: string[] = [];

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        subdirs.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }

    // Batch stat calls in chunks of 32 for fast NTFS traversal
    for (let i = 0; i < files.length; i += 32) {
      if (options.signal?.aborted) return;
      const chunk = files.slice(i, i + 32);
      await Promise.all(
        chunk.map(async (full) => {
          try {
            const st = await fs.lstat(full);
            if (st.isSymbolicLink()) return;
            if (st.nlink > 1 && st.ino !== 0) {
              const key = `${String(st.dev)}:${String(st.ino)}`;
              if (seenInodes.has(key)) return;
              seenInodes.add(key);
            }
            sizeBytes += st.size;
            fileCount += 1;
            if (st.mtimeMs > latestMtimeMs) latestMtimeMs = st.mtimeMs;
            options.onFile?.(full);
          } catch {
            // Skip unreadable/vanished files
          }
        })
      );
    }

    // Recurse into subdirectories in bounded batches of 8
    for (let i = 0; i < subdirs.length; i += 8) {
      if (options.signal?.aborted) return;
      await Promise.all(subdirs.slice(i, i + 8).map((sub) => walk(sub)));
    }
  }

  await walk(targetPath);
  return { sizeBytes, fileCount, latestMtimeMs, kind: 'directory' };
}

export function makeFindingId(ruleId: string, targetPath: string): string {
  let hash = 2166136261;
  const input = `${ruleId}:${targetPath.toLowerCase()}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${ruleId}-${(hash >>> 0).toString(16)}`;
}

export function buildRuleFinding(
  rule: JunkRule,
  targetPath: string,
  stats: PathStats,
  extraMeta: Record<string, unknown> = {}
): Finding {
  return {
    id: makeFindingId(rule.id, targetPath),
    path: targetPath,
    sizeBytes: stats.sizeBytes,
    kind: rule.command ? 'command' : stats.kind,
    category: rule.category,
    ruleId: rule.id,
    tier: rule.tier,
    reason: rule.reason,
    regenCost: rule.regenCost,
    requiresAdmin: rule.requiresAdmin,
    preChecks: rule.preChecks,
    lastModified: new Date(stats.latestMtimeMs).toISOString(),
    meta: {
      fileCount: stats.fileCount,
      ruleName: rule.name,
      ...(rule.command ? { command: rule.command } : {}),
      ...extraMeta,
    },
  };
}
