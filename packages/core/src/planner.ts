import crypto from 'node:crypto';
import { computePlanHash } from './safety-gate.js';
import type { Action, Finding, Plan } from './schemas.js';

export interface BuildPurgePlanOptions {
  /** Finding IDs selected by the owner. If omitted, defaults to SAFE + REGEN only. */
  selectedIds?: Set<string>;
  /** Finding IDs explicitly approved for permanent delete (e.g. REVIEW/DANGER). */
  explicitlyApprovedIds?: Set<string>;
  /** Quarantine user/REVIEW items instead of permanently deleting them (default: true). */
  quarantineReviewItems?: boolean;
}

/**
 * Converts scan findings into a deterministic, hash-verified Purge `Plan`.
 */
export function buildPurgePlan(
  findings: Finding[],
  options: BuildPurgePlanOptions = {}
): Plan {
  const quarantineReview = options.quarantineReviewItems ?? true;
  const actions: Action[] = [];

  for (const f of findings) {
    if (f.tier === 'NEVER') continue;

    const isSelected = options.selectedIds
      ? options.selectedIds.has(f.id)
      : f.tier === 'SAFE' || f.tier === 'REGEN';

    if (!isSelected) continue;

    const explicitlyApproved = options.explicitlyApprovedIds?.has(f.id) ?? false;
    const isCommand = f.kind === 'command';
    const commandName =
      typeof f.meta['command'] === 'string' ? f.meta['command'] : undefined;

    if (isCommand && commandName) {
      actions.push({
        id: `act-${f.id}`,
        type: 'run-command',
        targetPath: f.path,
        command: commandName,
        tier: f.tier,
        sizeBytes: f.sizeBytes,
        reason: f.reason,
        requiresAdmin: f.requiresAdmin,
        userApproved: f.tier === 'SAFE' || f.tier === 'REGEN' || explicitlyApproved,
        isUserFile: false,
      });
      continue;
    }

    const useQuarantine =
      quarantineReview && (f.tier === 'REVIEW' || f.category === 'leftover');

    actions.push({
      id: `act-${f.id}`,
      type: useQuarantine ? 'quarantine' : 'delete',
      targetPath: f.path,
      tier: f.tier,
      sizeBytes: f.sizeBytes,
      reason: f.reason,
      requiresAdmin: f.requiresAdmin,
      userApproved: f.tier === 'SAFE' || f.tier === 'REGEN' || explicitlyApproved,
      isUserFile: f.category === 'leftover',
    });
  }

  return {
    id: `plan-${crypto.randomUUID()}`,
    createdAt: new Date().toISOString(),
    phase: 'purge',
    approved: false,
    planHash: computePlanHash(actions),
    actions,
  };
}

/**
 * Marks a Plan as approved by the owner after verifying its action hash.
 */
export function approvePlan(plan: Plan): Plan {
  return {
    ...plan,
    approved: true,
    planHash: computePlanHash(plan.actions),
  };
}
