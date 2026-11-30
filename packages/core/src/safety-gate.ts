import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Action, Plan, ProtectedConfig } from './schemas.js';

export class SafetyViolationError extends Error {
  public readonly code: string;
  public readonly targetPath: string;

  constructor(code: string, message: string, targetPath: string) {
    super(message);
    this.name = 'SafetyViolationError';
    this.code = code;
    this.targetPath = targetPath;
  }
}

export interface SafetyGateOptions {
  protectedConfig: ProtectedConfig;
  userProtectedPaths?: string[];
  resolveRealPath?: (p: string) => string;
  isCloudPlaceholder?: (p: string) => boolean;
  isGitTrackedDirty?: (p: string) => boolean;
}

/**
 * Normalizes a Windows path for security comparisons:
 * - strips `\\?\` and `\\.\` device prefixes
 * - normalizes slashes to `\`
 * - resolves `.` and `..`
 * - strips trailing dots/spaces on segments (Windows Win32 quirk)
 * - lowercases for case-insensitive comparison
 */
export function normalizeWindowsPath(rawPath: string): string {
  let p = rawPath.trim();
  if (p.startsWith('\\\\?\\UNC\\')) {
    p = '\\\\' + p.slice(8);
  } else if (p.startsWith('\\\\?\\') || p.startsWith('\\\\.\\')) {
    p = p.slice(4);
  }

  p = p.replace(/\//g, '\\');
  p = path.win32.normalize(p);

  // Strip trailing dots and spaces from each segment except drive root
  const parts = p.split('\\');
  const cleaned = parts.map((seg, idx) => {
    if (idx === 0 && /^[a-zA-Z]:$/.test(seg)) return seg.toLowerCase();
    return seg.replace(/[. ]+$/, '').toLowerCase();
  });

  let joined = cleaned.join('\\');
  if (joined.length > 3 && joined.endsWith('\\')) {
    joined = joined.slice(0, -1);
  }
  return joined;
}

function defaultResolveRealPath(targetPath: string): string {
  const cleaned = targetPath.replace(/^\\\\\?\\/, '');
  try {
    return fs.realpathSync.native(cleaned);
  } catch {
    // Walk up to nearest existing ancestor to resolve symlinks/junctions
    const parsed = path.win32.parse(cleaned);
    let current = cleaned;
    const tail: string[] = [];
    while (current.length > parsed.root.length) {
      try {
        const real = fs.realpathSync.native(current);
        return path.win32.join(real, ...tail.reverse());
      } catch {
        const base = path.win32.basename(current);
        const parent = path.win32.dirname(current);
        if (parent === current) break;
        tail.push(base);
        current = parent;
      }
    }
    return cleaned;
  }
}

/**
 * Computes a deterministic SHA-256 hash of a Plan's actions for approval verification.
 */
export function computePlanHash(actions: Action[]): string {
  const canonical = JSON.stringify(
    actions.map((a) => ({
      id: a.id,
      type: a.type,
      targetPath: a.targetPath,
      destinationPath: a.destinationPath ?? null,
      command: a.command ?? null,
      commandArgs: a.commandArgs ?? null,
      tier: a.tier,
    }))
  );
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Deterministic safety gate that validates every Action and Plan before execution.
 * Protected paths and rules are enforced in code regardless of LLM or config input.
 */
export class SafetyGate {
  private readonly normalizedRoots: string[];
  private readonly normalizedAllowedSubpaths: string[];
  private readonly protectedSegments: Set<string>;
  private readonly protectedFileRegexes: RegExp[];
  private readonly allowedCommands: Set<string>;
  private readonly userProtected: string[];
  private readonly resolveRealPath: (p: string) => string;
  private readonly isCloudPlaceholder: (p: string) => boolean;
  private readonly isGitTrackedDirty: (p: string) => boolean;

  constructor(options: SafetyGateOptions) {
    const cfg = options.protectedConfig;
    this.normalizedRoots = cfg.protectedRoots.map(normalizeWindowsPath);
    this.normalizedAllowedSubpaths = cfg.allowedSystemSubpaths.map(normalizeWindowsPath);
    this.protectedSegments = new Set(cfg.protectedPathSegments.map((s) => s.toLowerCase()));
    this.protectedFileRegexes = cfg.protectedFilePatterns.map((p) => new RegExp(p, 'i'));
    this.allowedCommands = new Set(cfg.allowedCommands.map((c) => c.toLowerCase()));
    this.userProtected = (options.userProtectedPaths ?? []).map(normalizeWindowsPath);
    this.resolveRealPath = options.resolveRealPath ?? defaultResolveRealPath;
    this.isCloudPlaceholder = options.isCloudPlaceholder ?? (() => false);
    this.isGitTrackedDirty = options.isGitTrackedDirty ?? (() => false);
  }

  public validatePath(rawPath: string): string {
    if (!rawPath || rawPath.trim().length === 0) {
      throw new SafetyViolationError('EMPTY_PATH', 'Target path cannot be empty', rawPath);
    }

    const resolved = this.resolveRealPath(rawPath);
    const norm = normalizeWindowsPath(resolved);
    const normInput = normalizeWindowsPath(rawPath);

    // Check both input-normalized and symlink-resolved-normalized
    for (const candidate of [normInput, norm]) {
      this.assertSafeNormalizedPath(candidate, rawPath);
    }

    if (this.isCloudPlaceholder(resolved)) {
      throw new SafetyViolationError(
        'CLOUD_PLACEHOLDER',
        `Refusing to touch OneDrive/cloud placeholder: ${rawPath}`,
        rawPath
      );
    }

    return norm;
  }

  private assertSafeNormalizedPath(norm: string, rawPath: string): void {
    // 1. Block drive roots (e.g. "c:\") and UNC roots
    if (/^[a-z]:\\?$/.test(norm) || /^\\\\[^\\]+\\[^\\]+\\?$/.test(norm)) {
      throw new SafetyViolationError('DRIVE_ROOT', `Cannot target drive/UNC root: ${rawPath}`, rawPath);
    }

    // 2. Block user profile roots (c:\users\<name>) and AppData roots themselves
    if (/^[a-z]:\\users\\[^\\]+$/.test(norm)) {
      throw new SafetyViolationError('PROFILE_ROOT', `Cannot target user profile root: ${rawPath}`, rawPath);
    }
    if (/^[a-z]:\\users\\[^\\]+\\appdata(\\(local|roaming|locallow))?$/.test(norm)) {
      throw new SafetyViolationError('APPDATA_ROOT', `Cannot target AppData root: ${rawPath}`, rawPath);
    }

    // 3. Block user-configured protected paths
    for (const up of this.userProtected) {
      if (norm === up || norm.startsWith(up + '\\')) {
        throw new SafetyViolationError(
          'USER_PROTECTED_PATH',
          `Path is in user-protected list: ${rawPath}`,
          rawPath
        );
      }
    }

    // 4. Block protected system roots unless inside an explicitly allowed system subpath
    for (const root of this.normalizedRoots) {
      if (norm === root || norm.startsWith(root + '\\')) {
        const isAllowed = this.normalizedAllowedSubpaths.some(
          (allowed) => norm === allowed || norm.startsWith(allowed + '\\')
        );
        if (!isAllowed) {
          throw new SafetyViolationError(
            'PROTECTED_ROOT',
            `Path is inside protected system root (${root}): ${rawPath}`,
            rawPath
          );
        }
      }
    }

    // 5. Block protected path segments (.git, .ssh, .gnupg, etc.)
    const segments = norm.split('\\').filter(Boolean);
    for (const seg of segments) {
      if (this.protectedSegments.has(seg)) {
        throw new SafetyViolationError(
          'PROTECTED_SEGMENT',
          `Path contains protected segment "${seg}": ${rawPath}`,
          rawPath
        );
      }
    }

    // 6. Block protected file patterns (.env*, *.jks, *.pfx, etc.)
    const fileName = segments[segments.length - 1] ?? '';
    for (const regex of this.protectedFileRegexes) {
      if (regex.test(fileName)) {
        throw new SafetyViolationError(
          'PROTECTED_FILE',
          `File matches protected pattern: ${rawPath}`,
          rawPath
        );
      }
    }
  }

  public validateAction(action: Action): void {
    if (action.tier === 'NEVER') {
      throw new SafetyViolationError(
        'NEVER_TIER',
        `Action ${action.id} has tier NEVER and is forbidden`,
        action.targetPath
      );
    }

    if (action.type === 'run-command') {
      const cmd = (action.command ?? '').trim().toLowerCase();
      const baseCmd = path.win32.basename(cmd).replace(/\.exe$/i, '');
      if (!cmd || (!this.allowedCommands.has(cmd) && !this.allowedCommands.has(baseCmd))) {
        throw new SafetyViolationError(
          'DISALLOWED_COMMAND',
          `Command "${action.command ?? ''}" is not on the allow-list`,
          action.targetPath
        );
      }
      return;
    }

    this.validatePath(action.targetPath);

    if (action.destinationPath) {
      this.validatePath(action.destinationPath);
    }

    if (action.type === 'delete') {
      if (action.isUserFile && !action.userApproved) {
        throw new SafetyViolationError(
          'UNAPPROVED_USER_DELETE',
          `Cannot permanently delete user file without explicit approval: ${action.targetPath}`,
          action.targetPath
        );
      }
      if ((action.tier === 'REVIEW' || action.tier === 'DANGER') && !action.userApproved) {
        throw new SafetyViolationError(
          'UNAPPROVED_TIER_DELETE',
          `Cannot delete ${action.tier} item without explicit approval: ${action.targetPath}`,
          action.targetPath
        );
      }
      if (this.isGitTrackedDirty(action.targetPath)) {
        throw new SafetyViolationError(
          'GIT_TRACKED_DIRTY',
          `Refusing to delete tracked/dirty git path: ${action.targetPath}`,
          action.targetPath
        );
      }
    }
  }

  public validatePlan(plan: Plan, options: { requireApproved?: boolean } = {}): void {
    const requireApproved = options.requireApproved ?? true;
    const expectedHash = computePlanHash(plan.actions);
    if (plan.planHash !== expectedHash) {
      throw new SafetyViolationError(
        'PLAN_HASH_MISMATCH',
        'Plan hash does not match its actions; refusing execution',
        plan.id
      );
    }
    if (requireApproved && !plan.approved) {
      throw new SafetyViolationError(
        'PLAN_NOT_APPROVED',
        'Plan has not been approved by the owner',
        plan.id
      );
    }

    for (const action of plan.actions) {
      this.validateAction(action);
    }
  }
}
