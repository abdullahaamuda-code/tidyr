import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DuplicateScanner,
  LargeOldFileScanner,
  OrphanAppDataScanner,
} from './scanners/extras-scanner.js';
import { WeeklyScanScheduler } from './scheduler.js';
import { SpotlessDb } from './sqlite-store.js';

describe('M6 Extras: Duplicate, LargeOld, Orphan scanners & Scheduler', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('detects exact duplicates via 64KB + full SHA-256 while ignoring same-size different files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-dup-'));
    tempDirs.push(root);

    const payloadA = crypto.randomBytes(80 * 1024);
    const payloadB = crypto.randomBytes(80 * 1024);

    await fs.writeFile(path.join(root, 'a.bin'), payloadA);
    await fs.writeFile(path.join(root, 'a-copy.bin'), payloadA);
    await fs.writeFile(path.join(root, 'b.bin'), payloadB);

    const scanner = new DuplicateScanner(1024);
    const findings = [];
    for await (const f of scanner.scan({ rulesDir: '', leftoverRoots: [root] })) {
      findings.push(f);
    }

    expect(findings).toHaveLength(1);
    expect(findings[0]?.path).toBe(path.join(root, 'a-copy.bin'));
    expect(findings[0]?.tier).toBe('REVIEW');
    expect(findings[0]?.meta['keepPath']).toBe(path.join(root, 'a.bin'));
  });

  it('finds large old files and orphan AppData folders', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotless-extra-'));
    tempDirs.push(root);

    const oldFile = path.join(root, 'huge.iso');
    await fs.writeFile(oldFile, Buffer.alloc(4096));
    const twoYearsAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    await fs.utimes(oldFile, twoYearsAgo, twoYearsAgo);

    const largeScanner = new LargeOldFileScanner({ minBytes: 1024, minAgeDays: 365 });
    const largeFindings = [];
    for await (const f of largeScanner.scan({ rulesDir: '', leftoverRoots: [root] })) {
      largeFindings.push(f);
    }
    expect(largeFindings).toHaveLength(1);
    expect(largeFindings[0]?.ruleId).toBe('extra-large-old-file');

    const appData = path.join(root, 'AppData');
    await fs.mkdir(path.join(appData, 'InstalledApp'), { recursive: true });
    await fs.writeFile(path.join(appData, 'InstalledApp', 'data.bin'), '123');
    await fs.mkdir(path.join(appData, 'UninstalledOldApp'), { recursive: true });
    await fs.writeFile(path.join(appData, 'UninstalledOldApp', 'cache.bin'), '123456');

    const orphanScanner = new OrphanAppDataScanner({
      installedApps: ['InstalledApp'],
      appDataRoots: [appData],
    });
    const orphanFindings = [];
    for await (const f of orphanScanner.scan({ rulesDir: '' })) {
      orphanFindings.push(f);
    }
    expect(orphanFindings).toHaveLength(1);
    expect(orphanFindings[0]?.meta['folderName']).toBe('UninstalledOldApp');
  });

  it('WeeklyScanScheduler stores notify-only config and builds schtasks args', () => {
    const store = new SpotlessDb(':memory:');
    const scheduler = new WeeklyScanScheduler(store);

    const saved = scheduler.saveConfig({
      enabled: true,
      dayOfWeek: 'SUN',
      timeHHMM: '09:30',
    });
    expect(saved.notifyOnly).toBe(true);
    expect(scheduler.getConfig().timeHHMM).toBe('09:30');

    const args = scheduler.buildSchtasksArgs('C:\\Program Files\\Spotless\\Spotless.exe', saved);
    expect(args.join(' ')).toContain('--scan-notify-only');
    store.close();
  });
});
