import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { SafetyGate } from './safety-gate.js';
import type { Action, Plan } from './schemas.js';

const execFileAsync = promisify(execFile);

export type CommandExecFn = (
  file: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string }>;

const ALLOWED_SERVICES = new Set(['wuauserv', 'bits', 'dosvc']);

const COMMAND_SPECS: Record<string, { file: string; args: string[] }> = {
  'cleanmgr-recycle-bin': {
    file: 'powershell.exe',
    args: [
      '-NoProfile',
      '-Command',
      '(New-Object -ComObject Shell.Application).NameSpace(0xA).Items() | ForEach-Object { Remove-Item -LiteralPath $_.Path -Recurse -Force -ErrorAction SilentlyContinue }',
    ],
  },
  'dism-component-cleanup': {
    file: 'dism.exe',
    args: ['/Online', '/Cleanup-Image', '/StartComponentCleanup'],
  },
  'wsreset': {
    file: 'wsreset.exe',
    args: [],
  },
  'trim-c': {
    file: 'powershell.exe',
    args: ['-NoProfile', '-Command', 'Optimize-Volume -DriveLetter C -ReTrim'],
  },
  'vssadmin-keep-latest': {
    file: 'vssadmin.exe',
    args: ['delete', 'shadows', '/for=C:', '/oldest', '/quiet'],
  },
  'pnputil-cleanup': {
    file: 'pnputil.exe',
    args: ['/enum-drivers'],
  },
  'vhdx-compact': {
    file: 'powershell.exe',
    args: ['-NoProfile', '-Command', 'Get-ChildItem "$env:LOCALAPPDATA\\Docker\\wsl\\data\\ext4.vhdx" -ErrorAction SilentlyContinue | ForEach-Object { Optimize-VHD -Path $_.FullName -Mode Full }'],
  },
};

export function signPlanToken(plan: Plan, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${plan.id}:${plan.planHash}`)
    .digest('hex');
}

export function verifyPlanToken(plan: Plan, token: string, secret: string): boolean {
  const expected = signPlanToken(plan, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(token, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Elevated helper runner that verifies a main-process HMAC token and re-runs
 * `SafetyGate` before executing allow-listed admin commands or stopping/starting services.
 */
export class ElevatedHelper {
  private readonly safetyGate: SafetyGate;
  private readonly secret: string;
  private readonly execFn: CommandExecFn;

  constructor(options: {
    safetyGate: SafetyGate;
    secret: string;
    execFn?: CommandExecFn;
  }) {
    this.safetyGate = options.safetyGate;
    this.secret = options.secret;
    this.execFn =
      options.execFn ??
      ((file, args) => execFileAsync(file, args, { windowsHide: true, timeout: 120_000 }));
  }

  public verifyAndValidatePlan(plan: Plan, token: string): void {
    if (!verifyPlanToken(plan, token, this.secret)) {
      throw new Error('Invalid elevated plan token');
    }
    this.safetyGate.validatePlan(plan, { requireApproved: true });
  }

  public async runCommandAction(action: Action): Promise<{ stdout: string; stderr: string }> {
    this.safetyGate.validateAction(action);
    const cmdKey = action.command ?? '';
    const spec = COMMAND_SPECS[cmdKey];
    if (!spec) {
      throw new Error(`Unsupported elevated command key: ${cmdKey}`);
    }
    return this.execFn(spec.file, spec.args);
  }

  /**
   * Stops allow-listed Windows services, runs `fn`, and always restarts them in `finally`.
   */
  public async withStoppedServices<T>(
    services: string[],
    fn: () => Promise<T>
  ): Promise<T> {
    const valid = services.filter((s) => ALLOWED_SERVICES.has(s.toLowerCase()));
    if (valid.length !== services.length) {
      throw new Error('Attempted to stop a non-allow-listed Windows service');
    }

    const stopped: string[] = [];
    try {
      for (const svc of valid) {
        await this.execFn('net.exe', ['stop', svc]).catch(() => ({ stdout: '', stderr: '' }));
        stopped.push(svc);
      }
      return await fn();
    } finally {
      for (const svc of stopped.reverse()) {
        await this.execFn('net.exe', ['start', svc]).catch(() => ({ stdout: '', stderr: '' }));
      }
    }
  }
}
