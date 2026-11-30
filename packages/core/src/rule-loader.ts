import fs from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import {
  JunkRuleSchema,
  ProtectedConfigSchema,
  type JunkRule,
  type PreCheck,
  type ProtectedConfig,
} from './schemas.js';

const RULE_FILES = ['system.json', 'browsers.json', 'app-caches.json', 'dev-tools.json'];

/**
 * Expands Windows `%VAR%` environment variables in a path template.
 */
export function expandEnvVars(
  template: string,
  env: Record<string, string | undefined> = process.env
): string {
  return template.replace(/%([^%]+)%/g, (match, varName: string) => {
    const direct = env[varName];
    if (direct !== undefined) return direct;
    const upper = varName.toUpperCase();
    for (const [k, v] of Object.entries(env)) {
      if (k.toUpperCase() === upper && v !== undefined) {
        return v;
      }
    }
    return match;
  });
}

/**
 * Loads and validates all junk rule JSON files from the given rules directory.
 */
export async function loadJunkRules(rulesDir: string): Promise<JunkRule[]> {
  const allRules: JunkRule[] = [];
  for (const fileName of RULE_FILES) {
    const fullPath = path.join(rulesDir, fileName);
    const raw = await fs.readFile(fullPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const rules = JunkRuleSchema.array().parse(parsed);
    allRules.push(...rules);
  }
  return allRules;
}

/**
 * Loads and validates `protected.json` from the given rules directory.
 */
export async function loadProtectedConfig(rulesDir: string): Promise<ProtectedConfig> {
  const fullPath = path.join(rulesDir, 'protected.json');
  const raw = await fs.readFile(fullPath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return ProtectedConfigSchema.parse(parsed);
}

/**
 * Expands environment variables and glob patterns for a rule into concrete filesystem paths.
 */
export async function expandRulePaths(
  rule: JunkRule,
  env: Record<string, string | undefined> = process.env
): Promise<string[]> {
  const results = new Set<string>();

  for (const rawPattern of rule.paths) {
    const expanded = expandEnvVars(rawPattern, env);
    if (expanded.includes('%')) {
      continue;
    }

    if (expanded.includes('*') || expanded.includes('?')) {
      const posixPattern = expanded.replace(/\\/g, '/');
      const matches = await fg(posixPattern, {
        onlyFiles: false,
        markDirectories: false,
        dot: true,
        suppressErrors: true,
        followSymbolicLinks: false,
      });
      for (const m of matches) {
        results.add(path.win32.normalize(m));
      }
    } else {
      try {
        await fs.lstat(expanded);
        results.add(path.win32.normalize(expanded));
      } catch {
        // Path does not exist on this machine
      }
    }
  }

  return Array.from(results);
}

export interface PreCheckContext {
  runningProcesses: Set<string>;
  fileMtimeMs?: number;
  nowMs?: number;
  isGitDirty?: boolean;
}

export interface PreCheckResult {
  passed: boolean;
  blockedReason?: string;
}

/**
 * Evaluates all pre-checks for a rule or finding against runtime context.
 */
export function evaluatePreChecks(
  preChecks: PreCheck[],
  ctx: PreCheckContext
): PreCheckResult {
  const now = ctx.nowMs ?? Date.now();

  for (const check of preChecks) {
    switch (check.type) {
      case 'minAgeDays': {
        if (ctx.fileMtimeMs !== undefined) {
          const ageDays = (now - ctx.fileMtimeMs) / (1000 * 60 * 60 * 24);
          if (ageDays < check.days) {
            return {
              passed: false,
              blockedReason: `File is newer than ${String(check.days)} day(s)`,
            };
          }
        }
        break;
      }
      case 'processNotRunning': {
        for (const proc of check.processNames) {
          if (ctx.runningProcesses.has(proc.toLowerCase())) {
            return {
              passed: false,
              blockedReason: `Process ${proc} is currently running`,
            };
          }
        }
        break;
      }
      case 'gitClean': {
        if (ctx.isGitDirty) {
          return {
            passed: false,
            blockedReason: 'Git repository has uncommitted changes',
          };
        }
        break;
      }
      case 'serviceStop': {
        // Handled by elevated helper in M3; allowed during scan
        break;
      }
    }
  }

  return { passed: true };
}
