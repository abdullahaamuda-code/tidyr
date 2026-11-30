import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Finding } from '../schemas.js';
import { makeFindingId, measurePath, type ScanContext, type Scanner } from './types.js';

async function hashSlice(filePath: string, maxBytes?: number): Promise<string | null> {
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const hash = crypto.createHash('sha256');
    const buf = Buffer.alloc(65536);
    let remaining = maxBytes ?? Number.POSITIVE_INFINITY;
    while (remaining > 0) {
      const toRead = Math.min(buf.length, remaining);
      const { bytesRead } = await handle.read(buf, 0, toRead, null);
      if (bytesRead === 0) break;
      hash.update(buf.subarray(0, bytesRead));
      remaining -= bytesRead;
    }
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/**
 * Finds exact duplicate files using size -> 64KB partial hash -> full SHA-256.
 * Emits `REVIEW` findings for extra copies while preserving the primary copy.
 */
export class DuplicateScanner implements Scanner {
  public readonly id = 'duplicate';
  private readonly minBytes: number;

  constructor(minBytes = 1024 * 1024) {
    this.minBytes = minBytes;
  }

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    const roots = ctx.leftoverRoots ?? [];
    const bySize = new Map<number, Array<{ path: string; mtimeMs: number }>>();

    async function collect(dirPath: string): Promise<void> {
      if (ctx.signal?.aborted) return;
      let entries;
      try {
        entries = await fs.readdir(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isSymbolicLink() || e.name === '.git' || e.name === 'node_modules') continue;
        const full = path.join(dirPath, e.name);
        if (e.isDirectory()) {
          await collect(full);
        } else if (e.isFile()) {
          const st = await fs.lstat(full).catch(() => null);
          if (!st || st.size < minSize) continue;
          const arr = bySize.get(st.size) ?? [];
          arr.push({ path: full, mtimeMs: st.mtimeMs });
          bySize.set(st.size, arr);
        }
      }
    }

    const minSize = this.minBytes;
    for (const root of roots) {
      await collect(root);
    }

    for (const [size, group] of bySize.entries()) {
      if (group.length < 2) continue;

      const byPartial = new Map<string, Array<{ path: string; mtimeMs: number }>>();
      for (const item of group) {
        const pHash = await hashSlice(item.path, 65536);
        if (!pHash) continue;
        const arr = byPartial.get(pHash) ?? [];
        arr.push(item);
        byPartial.set(pHash, arr);
      }

      for (const partialGroup of byPartial.values()) {
        if (partialGroup.length < 2) continue;

        const byFull = new Map<string, Array<{ path: string; mtimeMs: number }>>();
        for (const item of partialGroup) {
          const fHash = await hashSlice(item.path);
          if (!fHash) continue;
          const arr = byFull.get(fHash) ?? [];
          arr.push(item);
          byFull.set(fHash, arr);
        }

        for (const [sha256, dupes] of byFull.entries()) {
          if (dupes.length < 2) continue;
          // Keep the shortest path (or oldest) as primary
          dupes.sort((a, b) => a.path.length - b.path.length || a.mtimeMs - b.mtimeMs);
          const primary = dupes[0];
          if (!primary) continue;

          for (const extra of dupes.slice(1)) {
            yield {
              id: makeFindingId('dup-file', extra.path),
              path: extra.path,
              sizeBytes: size,
              kind: 'file',
              category: 'leftover',
              ruleId: 'extra-duplicate-file',
              tier: 'REVIEW',
              reason: `Exact duplicate (SHA-256) of ${primary.path}`,
              regenCost: 'none',
              requiresAdmin: false,
              preChecks: [],
              lastModified: new Date(extra.mtimeMs).toISOString(),
              meta: { keepPath: primary.path, sha256 },
            };
          }
        }
      }
    }
  }
}

/**
 * Finds large old files (>= 500 MB and untouched >= 365 days by default) as `REVIEW`.
 */
export class LargeOldFileScanner implements Scanner {
  public readonly id = 'large-old';
  private readonly minBytes: number;
  private readonly minAgeDays: number;

  constructor(options: { minBytes?: number; minAgeDays?: number } = {}) {
    this.minBytes = options.minBytes ?? 500 * 1024 * 1024;
    this.minAgeDays = options.minAgeDays ?? 365;
  }

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    const roots = ctx.leftoverRoots ?? [];
    const nowMs = ctx.nowMs ?? Date.now();
    const minAgeMs = this.minAgeDays * 24 * 60 * 60 * 1000;

    async function* walk(dirPath: string): AsyncIterable<Finding> {
      if (ctx.signal?.aborted) return;
      let entries;
      try {
        entries = await fs.readdir(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isSymbolicLink() || e.name === '.git') continue;
        const full = path.join(dirPath, e.name);
        if (e.isDirectory()) {
          yield* walk(full);
        } else if (e.isFile()) {
          const st = await fs.lstat(full).catch(() => null);
          if (!st) continue;
          if (st.size >= minBytes && nowMs - st.mtimeMs >= minAgeMs) {
            yield {
              id: makeFindingId('large-old', full),
              path: full,
              sizeBytes: st.size,
              kind: 'file',
              category: 'leftover',
              ruleId: 'extra-large-old-file',
              tier: 'REVIEW',
              reason: `Large file untouched for over ${String(minAgeDays)} days.`,
              regenCost: 'none',
              requiresAdmin: false,
              preChecks: [],
              lastModified: st.mtime.toISOString(),
              meta: {},
            };
          }
        }
      }
    }

    const minBytes = this.minBytes;
    const minAgeDays = this.minAgeDays;
    for (const root of roots) {
      yield* walk(root);
    }
  }
}

const CORE_VENDOR_ALLOWLIST = new Set([
  'microsoft',
  'windows',
  'google',
  'mozilla',
  'packages',
  'programs',
  'temp',
  'spotless',
  'npm',
  'pnpm',
  'python',
  'pip',
  'uv',
]);

/**
 * Flags top-level AppData folders that do not match any known installed app.
 */
export class OrphanAppDataScanner implements Scanner {
  public readonly id = 'orphan-appdata';
  private readonly installedApps: Set<string>;
  private readonly appDataRoots: string[];

  constructor(options: { installedApps: string[]; appDataRoots: string[] }) {
    this.installedApps = new Set(options.installedApps.map((a) => a.toLowerCase()));
    this.appDataRoots = options.appDataRoots;
  }

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    for (const root of this.appDataRoots) {
      let entries;
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const e of entries) {
        if (ctx.signal?.aborted) return;
        if (!e.isDirectory() || e.isSymbolicLink()) continue;

        const lower = e.name.toLowerCase();
        if (CORE_VENDOR_ALLOWLIST.has(lower)) continue;

        const isInstalled = Array.from(this.installedApps).some(
          (app) => app.includes(lower) || lower.includes(app)
        );
        if (isInstalled) continue;

        const full = path.join(root, e.name);
        const stats = await measurePath(full);
        if (!stats || stats.sizeBytes === 0) continue;

        yield {
          id: makeFindingId('orphan-appdata', full),
          path: full,
          sizeBytes: stats.sizeBytes,
          kind: 'directory',
          category: 'app-cache',
          ruleId: 'extra-orphan-appdata',
          tier: 'REVIEW',
          reason: `AppData folder "${e.name}" does not match installed applications.`,
          regenCost: 'medium',
          requiresAdmin: false,
          preChecks: [],
          lastModified: new Date(stats.latestMtimeMs).toISOString(),
          meta: { folderName: e.name },
        };
      }
    }
  }
}
