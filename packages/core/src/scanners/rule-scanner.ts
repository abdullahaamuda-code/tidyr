import {
  evaluatePreChecks,
  expandRulePaths,
  loadJunkRules,
} from '../rule-loader.js';
import type { Finding, JunkRule } from '../schemas.js';
import {
  buildRuleFinding,
  measurePath,
  type ScanContext,
  type Scanner,
} from './types.js';

export type RuleCategory = 'system' | 'browser' | 'app-cache' | 'dev-tool';

/**
 * Shared data-driven scanner that executes `packages/rules` JSON rules for a category.
 */
export class CategoryRuleScanner implements Scanner {
  public readonly id: string;
  private readonly category: RuleCategory;

  constructor(id: string, category: RuleCategory) {
    this.id = id;
    this.category = category;
  }

  public async *scan(ctx: ScanContext): AsyncIterable<Finding> {
    const allRules = await loadJunkRules(ctx.rulesDir);
    const rules = allRules.filter((r: JunkRule) => r.category === this.category);
    const runningProcesses = ctx.runningProcesses ?? new Set<string>();
    const nowMs = ctx.nowMs ?? Date.now();
    let filesSeen = 0;

    for (const rule of rules) {
      if (ctx.signal?.aborted) return;

      const resolvedPaths = await expandRulePaths(rule, ctx.env);
      for (const targetPath of resolvedPaths) {
        if (ctx.signal?.aborted) return;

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

        const preCheck = evaluatePreChecks(rule.preChecks, {
          runningProcesses,
          fileMtimeMs: stats.latestMtimeMs,
          nowMs,
        });

        yield buildRuleFinding(rule, targetPath, stats, {
          preCheckPassed: preCheck.passed,
          ...(preCheck.blockedReason ? { blockedReason: preCheck.blockedReason } : {}),
        });
      }
    }
  }
}

export function createSystemScanner(): Scanner {
  return new CategoryRuleScanner('system', 'system');
}

export function createBrowserScanner(): Scanner {
  return new CategoryRuleScanner('browser', 'browser');
}

export function createAppCacheScanner(): Scanner {
  return new CategoryRuleScanner('app-cache', 'app-cache');
}

export function createDevToolScanner(): Scanner {
  return new CategoryRuleScanner('dev-tool', 'dev-tool');
}
