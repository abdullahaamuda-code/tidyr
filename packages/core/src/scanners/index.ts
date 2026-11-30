export * from './types.js';
export * from './rule-scanner.js';
export * from './project-scanner.js';
export * from './leftover-scanner.js';
export * from './extras-scanner.js';

import type { Finding } from '../schemas.js';
import { LeftoverScanner } from './leftover-scanner.js';
import { ProjectScanner } from './project-scanner.js';
import {
  createAppCacheScanner,
  createBrowserScanner,
  createDevToolScanner,
  createSystemScanner,
} from './rule-scanner.js';
import type { ScanContext, Scanner } from './types.js';

export function createDefaultScanners(): Scanner[] {
  return [
    createSystemScanner(),
    createBrowserScanner(),
    createAppCacheScanner(),
    createDevToolScanner(),
    new ProjectScanner(),
    new LeftoverScanner(),
  ];
}

export async function runAllScanners(
  ctx: ScanContext,
  scanners: Scanner[] = createDefaultScanners()
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const scanner of scanners) {
    if (ctx.signal?.aborted) break;
    for await (const finding of scanner.scan(ctx)) {
      findings.push(finding);
    }
  }
  return findings;
}
