import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  ClassificationResultItem,
  DestinationFolderSummary,
  FileMetadataInput,
  GroqClient,
  LearnedRuleSummary,
} from '@spotless/llm';
import type { PendingQuestion, QuestionQueue } from './question-queue.js';
import { computePlanHash, type SafetyGate } from './safety-gate.js';
import type { Action, Plan } from './schemas.js';

const OrganizeMapSchema = z.object({
  extensionDestinations: z.record(z.string(), z.string()),
});

export interface MoveProposal {
  fileId: string;
  fileName: string;
  sourcePath: string;
  destinationPath: string;
  confidence: number;
  band: 'auto' | 'review';
  reason: string;
  sizeBytes: number;
}

export interface OrganizePlanResult {
  runId: string;
  proposals: MoveProposal[];
  questions: PendingQuestion[];
  plan: Plan;
}

const DEFAULT_DEST_ROOTS = ['Documents', 'Pictures', 'Videos', 'Music', 'Desktop', 'Projects'];

/**
 * Walks user destination roots (depth <= 2) to build the "where things go" folder map.
 */
export async function buildDestinationMap(
  userRoot: string,
  rootNames: string[] = DEFAULT_DEST_ROOTS
): Promise<DestinationFolderSummary[]> {
  const summaries: DestinationFolderSummary[] = [];

  async function summarizeDir(dirPath: string, depth: number): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    const typeHistogram: Record<string, number> = {};
    const sampleNames: string[] = [];
    const subdirs: string[] = [];

    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (depth < 2 && !e.name.startsWith('.')) {
          subdirs.push(path.join(dirPath, e.name));
        }
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase() || '(none)';
        typeHistogram[ext] = (typeHistogram[ext] ?? 0) + 1;
        if (sampleNames.length < 5) sampleNames.push(e.name);
      }
    }

    summaries.push({
      path: dirPath,
      relativePath: path.relative(userRoot, dirPath) || '.',
      depth,
      typeHistogram,
      sampleNames,
    });

    for (const sub of subdirs) {
      await summarizeDir(sub, depth + 1);
    }
  }

  for (const name of rootNames) {
    const full = path.join(userRoot, name);
    try {
      const st = await fs.lstat(full);
      if (st.isDirectory()) {
        await summarizeDir(full, 1);
      }
    } catch {
      // Root folder doesn't exist
    }
  }

  return summaries;
}

/**
 * Resolves a collision-safe destination path (`file (2).ext`) so moves never overwrite.
 */
export async function resolveCollisionSafeDest(
  destDir: string,
  fileName: string
): Promise<string> {
  const ext = path.extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;

  let candidate = path.join(destDir, fileName);
  for (let counter = 2; counter < 10_000; counter++) {
    try {
      await fs.lstat(candidate);
      candidate = path.join(destDir, `${stem} (${String(counter)})${ext}`);
    } catch {
      return candidate;
    }
  }
  return candidate;
}

function matchLearnedRule(
  file: FileMetadataInput,
  learnedRules: LearnedRuleSummary[]
): string | null {
  const lowerName = file.name.toLowerCase();
  for (const rule of learnedRules) {
    const pat = rule.pattern.toLowerCase();
    if (pat.startsWith('*.') && file.ext.toLowerCase() === pat.slice(1)) {
      return rule.destination;
    }
    if (lowerName.includes(pat)) {
      return rule.destination;
    }
  }
  return null;
}

/**
 * Phase 2 Organizer: rule-first classification + batched Groq LLM classification +
 * blocking QuestionQueue for low-confidence items.
 */
export class Organizer {
  private readonly safetyGate: SafetyGate;
  private readonly questionQueue: QuestionQueue;
  private readonly llmClient: GroqClient | undefined;

  constructor(options: {
    safetyGate: SafetyGate;
    questionQueue: QuestionQueue;
    llmClient?: GroqClient;
  }) {
    this.safetyGate = options.safetyGate;
    this.questionQueue = options.questionQueue;
    this.llmClient = options.llmClient;
  }

  public async planOrganize(options: {
    sourceDir: string;
    userRoot: string;
    rulesDir: string;
    localOnly?: boolean;
  }): Promise<OrganizePlanResult> {
    const runId = `org-${crypto.randomUUID()}`;
    const rawMap = await fs.readFile(path.join(options.rulesDir, 'organize-map.json'), 'utf8');
    const { extensionDestinations } = OrganizeMapSchema.parse(JSON.parse(rawMap) as unknown);

    const destinationMap = await buildDestinationMap(options.userRoot);
    const validDestSet = new Set(destinationMap.map((d) => d.path.toLowerCase()));
    const learnedRules = this.questionQueue.listLearnedRules();

    const entries = await fs.readdir(options.sourceDir, { withFileTypes: true }).catch(() => []);
    const files: FileMetadataInput[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      const fullPath = path.join(options.sourceDir, entry.name);

      try {
        this.safetyGate.validatePath(fullPath);
      } catch {
        // Protected file (e.g. desktop.ini, .jks, .env) -> skip silently
        continue;
      }

      const st = await fs.lstat(fullPath).catch(() => null);
      if (!st) continue;

      files.push({
        id: `f-${crypto.randomUUID().slice(0, 8)}`,
        name: entry.name,
        ext: path.extname(entry.name).toLowerCase(),
        sizeBytes: st.size,
        modified: st.mtime.toISOString(),
        parent: options.sourceDir,
      });
    }

    const proposals: MoveProposal[] = [];
    const questions: PendingQuestion[] = [];
    const ambiguous: FileMetadataInput[] = [];
    const fileById = new Map(files.map((f) => [f.id, f]));

    // 1. Rule-first pass
    for (const f of files) {
      const learnedDest = matchLearnedRule(f, learnedRules);
      if (learnedDest) {
        const absDest = path.isAbsolute(learnedDest)
          ? learnedDest
          : path.join(options.userRoot, learnedDest);
        const targetFile = await resolveCollisionSafeDest(absDest, f.name);
        proposals.push({
          fileId: f.id,
          fileName: f.name,
          sourcePath: path.join(f.parent, f.name),
          destinationPath: targetFile,
          confidence: 0.98,
          band: 'auto',
          reason: 'Matched learned rule',
          sizeBytes: f.sizeBytes,
        });
        continue;
      }

      const extRelDest = extensionDestinations[f.ext];
      if (extRelDest) {
        const absDest = path.join(options.userRoot, extRelDest);
        const targetFile = await resolveCollisionSafeDest(absDest, f.name);
        proposals.push({
          fileId: f.id,
          fileName: f.name,
          sourcePath: path.join(f.parent, f.name),
          destinationPath: targetFile,
          confidence: 0.92,
          band: 'auto',
          reason: `Matched extension rule (${f.ext})`,
          sizeBytes: f.sizeBytes,
        });
        continue;
      }

      ambiguous.push(f);
    }

    // 2. LLM pass in batches of 150 for remaining ambiguous files
    const llmResults: ClassificationResultItem[] = [];
    if (ambiguous.length > 0) {
      if (options.localOnly || !this.llmClient) {
        for (const f of ambiguous) {
          llmResults.push({
            id: f.id,
            category: 'unknown',
            action: 'ask',
            destination: null,
            newFolderSuggestion: null,
            probabilityNeeded: 0.5,
            confidence: 0,
            reason: 'Unknown file type (rules-only mode)',
            question: `Where should "${f.name}" go?`,
          });
        }
      } else {
        for (let i = 0; i < ambiguous.length; i += 150) {
          const batch = ambiguous.slice(i, i + 150);
          const res = await this.llmClient.classifyBatch(batch, destinationMap, learnedRules);
          llmResults.push(...res);
        }
      }
    }

    // 3. Enforce docs/04 post-rules on LLM outputs
    for (const item of llmResults) {
      const f = fileById.get(item.id);
      if (!f) continue;

      const sourcePath = path.join(f.parent, f.name);
      const rawDest = item.destination
        ? path.isAbsolute(item.destination)
          ? item.destination
          : path.join(options.userRoot, item.destination)
        : null;

      const destExistsInMap = rawDest !== null && validDestSet.has(rawDest.toLowerCase());

      if (
        item.action === 'ask' ||
        item.confidence < 0.5 ||
        (item.action === 'move' && !destExistsInMap)
      ) {
        const q = this.questionQueue.enqueue({
          id: `q-${crypto.randomUUID().slice(0, 8)}`,
          runId,
          filePath: sourcePath,
          prompt: item.question ?? `Where should "${f.name}" be moved?`,
          options: [
            ...(item.newFolderSuggestion ? [`Create: ${item.newFolderSuggestion}`] : []),
            'Documents',
            'Archive',
            'Keep here',
          ],
        });
        questions.push(q);
        continue;
      }

      if (item.action === 'move' && rawDest) {
        const targetFile = await resolveCollisionSafeDest(rawDest, f.name);
        proposals.push({
          fileId: f.id,
          fileName: f.name,
          sourcePath,
          destinationPath: targetFile,
          confidence: item.confidence,
          band: item.confidence >= 0.85 ? 'auto' : 'review',
          reason: item.reason,
          sizeBytes: f.sizeBytes,
        });
      }
    }

    // Only non-blocked move proposals enter the Plan (blocked questions wait for user)
    const actions: Action[] = proposals
      .filter((p) => p.band === 'auto')
      .map((p) => ({
        id: `move-${p.fileId}`,
        type: 'move',
        targetPath: p.sourcePath,
        destinationPath: p.destinationPath,
        tier: 'SAFE',
        sizeBytes: p.sizeBytes,
        reason: p.reason,
        requiresAdmin: false,
        userApproved: true,
        isUserFile: true,
      }));

    const plan: Plan = {
      id: runId,
      createdAt: new Date().toISOString(),
      phase: 'organize',
      approved: false,
      planHash: computePlanHash(actions),
      actions,
    };

    return { runId, proposals, questions, plan };
  }
}
