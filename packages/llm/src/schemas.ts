import { z } from 'zod';

export const FileCategorySchema = z.enum([
  'notes',
  'installer',
  'archive',
  'document',
  'image',
  'video',
  'audio',
  'code',
  'dataset',
  'ebook',
  'font',
  'temp',
  'duplicate-suspect',
  'unknown',
]);
export type FileCategory = z.infer<typeof FileCategorySchema>;

export const OrganizeActionSchema = z.enum(['move', 'delete', 'keep', 'ask']);
export type OrganizeAction = z.infer<typeof OrganizeActionSchema>;

export const ClassificationResultItemSchema = z.object({
  id: z.string().min(1),
  category: FileCategorySchema,
  action: OrganizeActionSchema,
  destination: z.string().nullable(),
  newFolderSuggestion: z.string().nullable().default(null),
  probabilityNeeded: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1),
  question: z.string().nullable().default(null),
});
export type ClassificationResultItem = z.infer<typeof ClassificationResultItemSchema>;

export const ClassificationResponseSchema = z.object({
  results: z.array(ClassificationResultItemSchema),
});
export type ClassificationResponse = z.infer<typeof ClassificationResponseSchema>;

export interface FileMetadataInput {
  id: string;
  name: string;
  ext: string;
  sizeBytes: number;
  modified: string;
  parent: string;
}

export interface DestinationFolderSummary {
  path: string;
  relativePath: string;
  depth: number;
  typeHistogram: Record<string, number>;
  sampleNames: string[];
}

export interface LearnedRuleSummary {
  pattern: string;
  destination: string;
}

export const CompanionReplySchema = z.object({
  reply: z.string().min(1),
  recommendedActionIds: z.array(z.string()).default([]),
  safeToClean: z.boolean().default(false),
  followUpPrompt: z.string().optional(),
});
export type CompanionReply = z.infer<typeof CompanionReplySchema>;

export const FolderInferenceItemSchema = z.object({
  id: z.string().min(1),
  sourcePath: z.string().min(1),
  suggestedFolder: z.string().min(1),
  confidence: z.number().min(0).max(1),
  friendlyReason: z.string().min(1),
  needsConfirmation: z.boolean().default(false),
});
export type FolderInferenceItem = z.infer<typeof FolderInferenceItemSchema>;

export const FolderInferenceResponseSchema = z.object({
  suggestions: z.array(FolderInferenceItemSchema),
});
export type FolderInferenceResponse = z.infer<typeof FolderInferenceResponseSchema>;
