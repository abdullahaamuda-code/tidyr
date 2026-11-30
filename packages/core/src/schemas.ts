import { z } from 'zod';

export const RiskTierSchema = z.enum(['SAFE', 'REGEN', 'REVIEW', 'DANGER', 'NEVER']);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const RegenCostSchema = z.enum(['none', 'low', 'medium', 'high']);
export type RegenCost = z.infer<typeof RegenCostSchema>;

export const PreCheckSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('minAgeDays'), days: z.number().nonnegative() }),
  z.object({ type: z.literal('processNotRunning'), processNames: z.array(z.string().min(1)) }),
  z.object({ type: z.literal('serviceStop'), services: z.array(z.string().min(1)) }),
  z.object({ type: z.literal('gitClean') }),
]);
export type PreCheck = z.infer<typeof PreCheckSchema>;

export const JunkRuleSchema = z.object({
  id: z.string().min(1),
  category: z.enum(['system', 'browser', 'app-cache', 'dev-tool', 'project', 'leftover']),
  name: z.string().min(1),
  paths: z.array(z.string().min(1)).min(1),
  tier: RiskTierSchema,
  reason: z.string().min(1),
  regenCost: RegenCostSchema,
  requiresAdmin: z.boolean(),
  preChecks: z.array(PreCheckSchema).default([]),
  command: z.string().optional(),
});
export type JunkRule = z.infer<typeof JunkRuleSchema>;

export const ProtectedConfigSchema = z.object({
  protectedRoots: z.array(z.string()),
  allowedSystemSubpaths: z.array(z.string()),
  protectedPathSegments: z.array(z.string()),
  protectedFilePatterns: z.array(z.string()),
  allowedCommands: z.array(z.string()),
});
export type ProtectedConfig = z.infer<typeof ProtectedConfigSchema>;

export const FindingSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  kind: z.enum(['file', 'directory', 'command']),
  category: z.enum(['system', 'browser', 'app-cache', 'dev-tool', 'project', 'leftover']),
  ruleId: z.string().min(1),
  tier: RiskTierSchema,
  reason: z.string().min(1),
  regenCost: RegenCostSchema,
  requiresAdmin: z.boolean(),
  preChecks: z.array(PreCheckSchema).default([]),
  lastModified: z.string().datetime(),
  lastAccessed: z.string().datetime().optional(),
  meta: z.record(z.string(), z.unknown()).default({}),
});
export type Finding = z.infer<typeof FindingSchema>;

export const ActionTypeSchema = z.enum([
  'delete',
  'quarantine',
  'move',
  'run-command',
  'compact-vhdx',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ActionSchema = z.object({
  id: z.string().min(1),
  type: ActionTypeSchema,
  targetPath: z.string().min(1),
  destinationPath: z.string().optional(),
  command: z.string().optional(),
  commandArgs: z.array(z.string()).optional(),
  tier: RiskTierSchema,
  sizeBytes: z.number().int().nonnegative().default(0),
  reason: z.string().min(1),
  requiresAdmin: z.boolean().default(false),
  userApproved: z.boolean().default(false),
  isUserFile: z.boolean().default(false),
});
export type Action = z.infer<typeof ActionSchema>;

export const PlanSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  phase: z.enum(['purge', 'organize']),
  approved: z.boolean().default(false),
  planHash: z.string().min(1),
  actions: z.array(ActionSchema),
});
export type Plan = z.infer<typeof PlanSchema>;

export const AuditLogEntrySchema = z.object({
  timestamp: z.string().datetime(),
  runId: z.string().min(1),
  actionId: z.string().optional(),
  event: z.string().min(1),
  status: z.enum(['info', 'success', 'skipped', 'error', 'blocked']),
  targetPath: z.string().optional(),
  details: z.record(z.string(), z.unknown()).default({}),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const UndoEntrySchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  actionType: ActionTypeSchema,
  originalPath: z.string().min(1),
  newPath: z.string().optional(),
  quarantineId: z.string().optional(),
  sha256: z.string().optional(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  undoneAt: z.string().datetime().optional(),
});
export type UndoEntry = z.infer<typeof UndoEntrySchema>;
