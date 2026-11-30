import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadProtectedConfig } from '../rule-loader.js';
import { SafetyGate } from '../safety-gate.js';
import { runAllScanners } from './index.js';

const RULES_DIR = path.resolve(import.meta.dirname, '../../../rules/rules');

describe('M2 Scanners on fixture tree', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('finds seeded junk across categories and emits zero protected items', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-fixture-'));
    tempDirs.push(root);

    const localAppData = path.join(root, 'AppData', 'Local');
    const appData = path.join(root, 'AppData', 'Roaming');
    const projectsRoot = path.join(root, 'Projects');
    const downloadsDir = path.join(root, 'Downloads');

    // 1. Seed system/browser/devtool caches
    const tempDir = path.join(localAppData, 'Temp');
    await fs.mkdir(tempDir, { recursive: true });
    await fs.writeFile(path.join(tempDir, 'junk.tmp'), Buffer.alloc(1024));

    const chromeCache = path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache');
    await fs.mkdir(chromeCache, { recursive: true });
    await fs.writeFile(path.join(chromeCache, 'f_0001'), Buffer.alloc(2048));

    const npmCache = path.join(localAppData, 'npm-cache');
    await fs.mkdir(npmCache, { recursive: true });
    await fs.writeFile(path.join(npmCache, 'pkg.tgz'), Buffer.alloc(4096));

    // 2. Seed Tauri + Node + Python projects + protected .env / .git
    const tauriProj = path.join(projectsRoot, 'voice-app');
    await fs.mkdir(path.join(tauriProj, 'src-tauri', 'target', 'release'), { recursive: true });
    await fs.writeFile(path.join(tauriProj, 'package.json'), '{}');
    await fs.writeFile(path.join(tauriProj, 'src-tauri', 'Cargo.toml'), '[package]');
    await fs.writeFile(path.join(tauriProj, 'src-tauri', 'target', 'release', 'app.exe'), Buffer.alloc(8192));
    await fs.writeFile(path.join(tauriProj, '.env'), 'SECRET=123');
    await fs.mkdir(path.join(tauriProj, '.git'), { recursive: true });
    await fs.writeFile(path.join(tauriProj, '.git', 'HEAD'), 'ref: refs/heads/main');

    const pyProj = path.join(projectsRoot, 'py-tool');
    await fs.mkdir(path.join(pyProj, '__pycache__'), { recursive: true });
    await fs.writeFile(path.join(pyProj, 'requirements.txt'), 'pytest');
    await fs.writeFile(path.join(pyProj, '__pycache__', 'mod.pyc'), Buffer.alloc(512));

    // 3. Seed leftovers in Downloads
    await fs.mkdir(path.join(downloadsDir, 'empty-folder'), { recursive: true });
    await fs.writeFile(path.join(downloadsDir, 'movie.crdownload'), Buffer.alloc(256));
    await fs.writeFile(path.join(downloadsDir, '~$report.docx'), Buffer.alloc(128));
    await fs.writeFile(path.join(downloadsDir, 'zero.txt'), '');

    const findings = await runAllScanners({
      rulesDir: RULES_DIR,
      projectsRoot,
      leftoverRoots: [downloadsDir],
      env: {
        USERPROFILE: root,
        LOCALAPPDATA: localAppData,
        APPDATA: appData,
        TEMP: tempDir,
        PROGRAMDATA: path.join(root, 'ProgramData'),
      },
    });

    const ruleIds = new Set(findings.map((f) => f.ruleId));
    expect(ruleIds.has('sys-user-temp')).toBe(true);
    expect(ruleIds.has('browser-chrome-cache')).toBe(true);
    expect(ruleIds.has('dev-npm-cache')).toBe(true);
    expect(ruleIds.has('project-tauri-src-tauri-target')).toBe(true);
    expect(ruleIds.has('project-python-__pycache__')).toBe(true);
    expect(ruleIds.has('leftover-partial-download')).toBe(true);
    expect(ruleIds.has('leftover-office-lock')).toBe(true);
    expect(ruleIds.has('leftover-zero-byte')).toBe(true);
    expect(ruleIds.has('leftover-empty-dir')).toBe(true);

    // Zero protected items emitted, and every filesystem finding passes SafetyGate.validatePath
    const protectedConfig = await loadProtectedConfig(RULES_DIR);
    const gate = new SafetyGate({ protectedConfig });
    for (const f of findings) {
      if (f.kind !== 'command') {
        expect(() => gate.validatePath(f.path)).not.toThrow();
      }
      expect(f.path).not.toContain('.env');
      expect(f.path).not.toContain('.git');
    }
  }, 15000);
});
