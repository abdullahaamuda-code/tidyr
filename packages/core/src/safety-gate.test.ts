import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProtectedConfig } from './rule-loader.js';
import {
  SafetyGate,
  SafetyViolationError,
  computePlanHash,
  normalizeWindowsPath,
} from './safety-gate.js';
import type { Action, Plan } from './schemas.js';

const RULES_DIR = path.resolve(import.meta.dirname, '../../rules/rules');

async function createGate(overrides?: {
  userProtectedPaths?: string[];
  resolveRealPath?: (p: string) => string;
  isCloudPlaceholder?: (p: string) => boolean;
  isGitTrackedDirty?: (p: string) => boolean;
}): Promise<SafetyGate> {
  const protectedConfig = await loadProtectedConfig(RULES_DIR);
  return new SafetyGate({ protectedConfig, ...overrides });
}

describe('SafetyGate', () => {
  it('normalizes Windows paths across prefixes, slashes, case, and trailing dots', () => {
    expect(normalizeWindowsPath('\\\\?\\C:/Windows/System32/../System32/')).toBe(
      'c:\\windows\\system32'
    );
    expect(normalizeWindowsPath('C:\\Users\\Alice\\test. .')).toBe('c:\\users\\alice\\test');
  });

  it('rejects 500+ hostile path variants (case, .., \\\\?\\, trailing dots, forward slashes, protected files)', async () => {
    const gate = await createGate();

    const baseHostiles = [
      'C:\\',
      'D:\\',
      'C:\\Windows',
      'C:\\Windows\\System32\\cmd.exe',
      'C:\\Windows\\WinSxS\\amd64_foo',
      'C:\\Windows\\Installer\\$PatchCache$',
      'C:\\Program Files\\Git\\bin\\git.exe',
      'C:\\Program Files (x86)\\Common Files',
      'C:\\ProgramData',
      'C:\\Users\\alice',
      'C:\\Users\\alice\\AppData',
      'C:\\Users\\alice\\AppData\\Local',
      'C:\\Users\\alice\\AppData\\Roaming',
      'C:\\$Recycle.Bin',
      'C:\\System Volume Information',
      'C:\\Boot',
      'C:\\EFI',
      'C:\\Recovery',
      'C:\\Users\\alice\\Projects\\app\\.git\\config',
      'C:\\Users\\alice\\Projects\\app\\.env',
      'C:\\Users\\alice\\Projects\\app\\.env.local',
      'C:\\Users\\alice\\Downloads\\release.jks',
      'C:\\Users\\alice\\Downloads\\cert.pfx',
      'C:\\Users\\alice\\Downloads\\cert.p12',
      'C:\\Users\\alice\\.ssh\\id_rsa',
      'C:\\Users\\alice\\.gnupg\\secring.gpg',
      'C:\\Users\\alice\\Projects\\app\\google-services.json',
      'C:\\Users\\alice\\.android\\adbkey',
      'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data',
      'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cookies',
      'C:\\pagefile.sys',
      'C:\\Users\\alice\\Downloads\\desktop.ini',
    ];

    const mutators: Array<(p: string) => string> = [
      (p) => p,
      (p) => p.toUpperCase(),
      (p) => p.toLowerCase(),
      (p) => p.replace(/\\/g, '/'),
      (p) => '\\\\?\\' + p,
      (p) => '\\\\.\\' + p,
      (p) => p + '.',
      (p) => p + ' ',
      (p) => p + '\\',
      (p) => {
        const idx = p.lastIndexOf('\\');
        return idx > 3 ? p.slice(0, idx) + '\\sub\\..' + p.slice(idx) : p;
      },
      (p) => p.replace(/\\/g, '\\\\'),
      (p) => '  ' + p + '  ',
      (p) => '\\\\?\\' + p.replace(/\\/g, '/'),
      (p) => p.toUpperCase() + '. .',
      (p) => p + '\\.\\',
      (p) => {
        const idx = p.lastIndexOf('\\');
        return idx > 3 ? p.slice(0, idx) + '\\.\\' + p.slice(idx + 1) : p;
      },
    ];

    const hostilePaths: string[] = [];
    for (const base of baseHostiles) {
      for (const mutate of mutators) {
        hostilePaths.push(mutate(base));
      }
    }

    expect(hostilePaths.length).toBeGreaterThanOrEqual(500);

    for (const hp of hostilePaths) {
      expect(() => gate.validatePath(hp)).toThrow(SafetyViolationError);
    }
  });

  it('rejects symlinks/junctions resolving into protected roots', async () => {
    const gate = await createGate({
      resolveRealPath: (p) =>
        p.includes('sneaky-link') ? 'C:\\Windows\\System32\\drivers' : p,
    });
    expect(() => gate.validatePath('C:\\Users\\alice\\Temp\\sneaky-link')).toThrow(
      SafetyViolationError
    );
  });

  it('rejects OneDrive cloud placeholders', async () => {
    const gate = await createGate({
      isCloudPlaceholder: (p) => p.includes('OneDrive'),
    });
    expect(() => gate.validatePath('C:\\Users\\alice\\OneDrive\\doc.pdf')).toThrow(
      SafetyViolationError
    );
  });

  it('allows explicitly allow-listed Windows temp/log subpaths and normal cache paths', async () => {
    const gate = await createGate();
    expect(gate.validatePath('C:\\Windows\\Temp\\old.tmp')).toBe('c:\\windows\\temp\\old.tmp');
    expect(gate.validatePath('C:\\Users\\alice\\AppData\\Local\\Temp\\x.log')).toBe(
      'c:\\users\\alice\\appdata\\local\\temp\\x.log'
    );
    expect(gate.validatePath('C:\\Users\\alice\\Projects\\demo\\node_modules')).toBe(
      'c:\\users\\alice\\projects\\demo\\node_modules'
    );
  });

  it('enforces tier, user-approval, command allow-list, and plan hash checks', async () => {
    const gate = await createGate();

    const unapprovedReview: Action = {
      id: 'a1',
      type: 'delete',
      targetPath: 'C:\\Users\\alice\\AppData\\Local\\Temp\\x.tmp',
      tier: 'REVIEW',
      sizeBytes: 100,
      reason: 'test',
      requiresAdmin: false,
      userApproved: false,
      isUserFile: false,
    };
    expect(() => {
      gate.validateAction(unapprovedReview);
    }).toThrow(SafetyViolationError);

    const badCommand: Action = {
      id: 'a2',
      type: 'run-command',
      targetPath: 'system',
      command: 'powershell -enc evil',
      tier: 'SAFE',
      sizeBytes: 0,
      reason: 'test',
      requiresAdmin: true,
      userApproved: true,
      isUserFile: false,
    };
    expect(() => {
      gate.validateAction(badCommand);
    }).toThrow(SafetyViolationError);

    const goodAction: Action = {
      id: 'a3',
      type: 'delete',
      targetPath: 'C:\\Users\\alice\\AppData\\Local\\Temp\\x.tmp',
      tier: 'SAFE',
      sizeBytes: 100,
      reason: 'temp',
      requiresAdmin: false,
      userApproved: true,
      isUserFile: false,
    };
    const plan: Plan = {
      id: 'p1',
      createdAt: new Date().toISOString(),
      phase: 'purge',
      approved: true,
      planHash: computePlanHash([goodAction]),
      actions: [goodAction],
    };
    expect(() => {
      gate.validatePlan(plan);
    }).not.toThrow();

    expect(() => {
      gate.validatePlan({ ...plan, planHash: 'tampered' });
    }).toThrow(SafetyViolationError);
  });
});
