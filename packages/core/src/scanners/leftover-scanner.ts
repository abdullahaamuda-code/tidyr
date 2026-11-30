import fs from 'node:fs/promises';
import path from 'node:path';
import type { Finding } from '../schemas.js';
import { makeFindingId, type ScanContext, type Scanner } from './types.js';

const PARTIAL_EXTS = new Set([
  '.crdownload',
  '.part',
  '.tmp',
  '.download',
  '.partial',
  '.fdmdownload',
]);

const OFFICE_LOCK_RE = /^(~\$.*\.(docx|xlsx|pptx)|\. ~lock\..*#|\.~lock\..*#)$/i;
const KEEP_ZERO_BYTE = new Set(['.gitkeep', '.keep', '__init__.py']);
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  '.venv',
  'venv',
  '.gradle',
  '.next',
  '.nuxt',
  'dist',
  'build',
  '__pycache__',
]);
const MAX_WALK_DEPTH = 3;

/**
 * Scans user-level directories (Downloads, Desktop, etc.) for clutter leftovers:
 * partial downloads, Office lock files, zero-byte files, and empty directories.
 */
export class LeftoverScanner implements Scanner {
  public readonly id = 'leftover';

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    const roots = ctx.leftoverRoots ?? [];
    let filesSeen = 0;

    for (const root of roots) {
      if (ctx.signal?.aborted) return;
      yield* this.walk(root, 0, ctx, () => {
        filesSeen++;
        return filesSeen;
      });
    }
  }

  private async *walk(
    dirPath: string,
    depth: number,
    ctx: ScanContext,
    incSeen: () => number
  ): AsyncIterable<Finding> {
    if (ctx.signal?.aborted || depth > MAX_WALK_DEPTH) return;

    let dir;
    try {
      dir = await fs.opendir(dirPath);
    } catch {
      return;
    }

    let entryCount = 0;
    try {
      for await (const entry of dir) {
        if (ctx.signal?.aborted) return;
        entryCount++;

        if (entry.isSymbolicLink() || SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dirPath, entry.name);

        if (entry.isDirectory()) {
          yield* this.walk(full, depth + 1, ctx, incSeen);
        } else if (entry.isFile()) {
          const seen = incSeen();
          ctx.onProgress?.({ scannerId: this.id, currentPath: full, filesSeen: seen });

          const st = await fs.lstat(full).catch(() => null);
          if (!st) continue;

          const ext = path.extname(entry.name).toLowerCase();
          const mtimeIso = st.mtime.toISOString();

          if (PARTIAL_EXTS.has(ext)) {
            yield {
              id: makeFindingId('leftover-partial', full),
              path: full,
              sizeBytes: st.size,
              kind: 'file',
              category: 'leftover',
              ruleId: 'leftover-partial-download',
              tier: 'SAFE',
              reason: `Incomplete/partial download (${ext}).`,
              regenCost: 'none',
              requiresAdmin: false,
              preChecks: [{ type: 'minAgeDays', days: 1 }],
              lastModified: mtimeIso,
              meta: { ext },
            };
          } else if (OFFICE_LOCK_RE.test(entry.name)) {
            yield {
              id: makeFindingId('leftover-office-lock', full),
              path: full,
              sizeBytes: st.size,
              kind: 'file',
              category: 'leftover',
              ruleId: 'leftover-office-lock',
              tier: 'SAFE',
              reason: 'Temporary Office lock file.',
              regenCost: 'none',
              requiresAdmin: false,
              preChecks: [],
              lastModified: mtimeIso,
              meta: {},
            };
          } else if (st.size === 0 && !KEEP_ZERO_BYTE.has(entry.name.toLowerCase())) {
            yield {
              id: makeFindingId('leftover-zero-byte', full),
              path: full,
              sizeBytes: 0,
              kind: 'file',
              category: 'leftover',
              ruleId: 'leftover-zero-byte',
              tier: 'REVIEW',
              reason: 'Zero-byte empty file.',
              regenCost: 'none',
              requiresAdmin: false,
              preChecks: [],
              lastModified: mtimeIso,
              meta: {},
            };
          }
        }
      }
    } catch {
      return;
    }

    if (entryCount === 0) {
      const st = await fs.lstat(dirPath).catch(() => null);
      if (st) {
        yield {
          id: makeFindingId('leftover-empty-dir', dirPath),
          path: dirPath,
          sizeBytes: 0,
          kind: 'directory',
          category: 'leftover',
          ruleId: 'leftover-empty-dir',
          tier: 'SAFE',
          reason: 'Empty directory.',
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
