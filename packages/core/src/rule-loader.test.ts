import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluatePreChecks,
  expandEnvVars,
  expandRulePaths,
  loadJunkRules,
  loadProtectedConfig,
} from './rule-loader.js';
import type { JunkRule } from './schemas.js';

const RULES_DIR = path.resolve(import.meta.dirname, '../../rules/rules');

describe('rule-loader', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('loads and validates all real rule packs from packages/rules', async () => {
    const rules = await loadJunkRules(RULES_DIR);
    expect(rules.length).toBeGreaterThan(20);
    expect(rules.some((r) => r.id === 'dev-playwright-mcp')).toBe(true);
    expect(rules.some((r) => r.id === 'dev-zcode-cache')).toBe(true);

    const protectedCfg = await loadProtectedConfig(RULES_DIR);
    expect(protectedCfg.protectedRoots).toContain('C:\\Windows');
  });

  it('expands Windows env vars case-insensitively and resolves globs on fixture tree', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-rules-'));
    tempDirs.push(root);

    const cacheDir = path.join(root, 'Chrome', 'User Data', 'Default', 'Cache');
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(path.join(cacheDir, 'data_0'), 'abc');

    expect(expandEnvVars('%localappdata%\\Chrome', { LOCALAPPDATA: root })).toBe(
      `${root}\\Chrome`
    );

    const rule: JunkRule = {
      id: 'test-chrome',
      category: 'browser',
      name: 'Chrome',
      paths: ['%LOCALAPPDATA%\\Chrome\\User Data\\*\\Cache'],
      tier: 'SAFE',
      reason: 'test',
      regenCost: 'low',
      requiresAdmin: false,
      preChecks: [],
    };

    const expanded = await expandRulePaths(rule, { LOCALAPPDATA: root });
    expect(expanded).toHaveLength(1);
    expect(expanded[0]?.toLowerCase()).toBe(path.win32.normalize(cacheDir).toLowerCase());
  });

  it('evaluates preChecks accurately', () => {
    const now = Date.now();
    const res1 = evaluatePreChecks([{ type: 'minAgeDays', days: 1 }], {
      runningProcesses: new Set(),
      fileMtimeMs: now - 1000 * 60 * 60, // 1 hour old
      nowMs: now,
    });
    expect(res1.passed).toBe(false);

    const res2 = evaluatePreChecks([{ type: 'processNotRunning', processNames: ['chrome.exe'] }], {
      runningProcesses: new Set(['chrome.exe']),
    });
    expect(res2.passed).toBe(false);

    const res3 = evaluatePreChecks([{ type: 'gitClean' }], {
      runningProcesses: new Set(),
      isGitDirty: false,
    });
    expect(res3.passed).toBe(true);
  });
});
