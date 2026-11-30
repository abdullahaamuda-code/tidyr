import type { z } from 'zod';
import { redactFileMetadata, redactUserPath } from './privacy.js';
import {
  ClassificationResponseSchema,
  CompanionReplySchema,
  FolderInferenceResponseSchema,
  type ClassificationResultItem,
  type CompanionReply,
  type DestinationFolderSummary,
  type FileMetadataInput,
  type FolderInferenceItem,
  type LearnedRuleSummary,
} from './schemas.js';

export interface GroqKeyState {
  key: string;
  cooldownUntilMs: number;
  tokensUsedToday: number;
}

export interface GroqClientOptions {
  keys: string[];
  model?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  onSentPayload?: (payloadSummary: {
    model: string;
    fileCount: number;
    redactedSampleParents: string[];
  }) => void;
}

const ORGANIZE_SYSTEM_PROMPT =
  'You organize files on a Windows PC for one owner who loves strict organization. ' +
  'You receive file metadata and a map of existing folders. Choose the best existing ' +
  'destination folder for each file, prefer existing folders over new ones, and follow ' +
  'learned rules exactly. Never invent paths. If you are not sure, set action to ask ' +
  'and write one short question with options. Respond only with JSON matching the schema.';

const TIER_DISPLAY_LABELS: Record<string, string> = {
  SAFE: 'Safe to clean',
  REGEN: 'Rebuilds automatically',
  REVIEW: 'Worth a quick look',
  DANGER: 'Needs extra confirm',
};

const COMPANION_SYSTEM_PROMPT =
  'You are Pip, a friendly, calm Windows PC helper inside Tidyr. ' +
  'Speak naturally in warm, plain English with clean paragraphs or short bulleted lines. ' +
  'NEVER use markdown asterisks (* or **) or # headings in your reply. ' +
  'Always refer to item badges by their exact UI labels: "Safe to clean" (never SAFE), "Rebuilds automatically" (never REGEN), "Worth a quick look" (never REVIEW), and "Needs extra confirm" (never DANGER). ' +
  'Use recentMessages and lastCleanSummary so you remember what you and the user just did or cleaned. ' +
  'If items remain after cleaning, explain simply that open apps lock some cache files or certain Windows folders need Administrator permission. ' +
  'Do NOT talk about "Worth a quick look" items unless the user asks about them. ' +
  'If the user asks you to select or mark items, include their exact IDs in recommendedActionIds and set safeToClean to true, and tell them the items are selected and ready to delete using the Clean button (never say they are already deleted). ' +
  'Respond ONLY with JSON: {"reply": string, "recommendedActionIds": string[], "safeToClean": boolean, "followUpPrompt"?: string}.';

const INFER_FOLDER_SYSTEM_PROMPT =
  'You are Pip, an AI file organizer. Inspect the existing folder names, sample filenames, ' +
  'and scattered filenames. Infer semantically where each scattered file belongs based on ' +
  'folder names and file names (e.g. lecture notes -> Documents\\Study, project assets -> Documents\\Projects, ' +
  'installers -> Archive\\Installers). Prefer existing folder paths. ' +
  'Respond ONLY with JSON: {"suggestions": [{"id": string, "sourcePath": string, "suggestedFolder": string, "confidence": number, "friendlyReason": string, "needsConfirmation": boolean}]}.';

/**
 * Groq OpenAI-compatible client with multi-key round-robin rotation, 429 cooldowns,
 * strict Zod validation with 1 retry, and graceful fallbacks.
 */
export class GroqClient {
  private readonly keyPool: GroqKeyState[];
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly onSentPayload: GroqClientOptions['onSentPayload'];
  private rrIndex = 0;

  constructor(options: GroqClientOptions) {
    this.keyPool = options.keys
      .map((k) => k.trim())
      .filter((k) => k.length > 0)
      .map((key) => ({ key, cooldownUntilMs: 0, tokensUsedToday: 0 }));
    this.model = options.model ?? 'openai/gpt-oss-120b';
    this.baseUrl = (options.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.onSentPayload = options.onSentPayload;
  }

  public getKeyCount(): number {
    return this.keyPool.length;
  }

  private pickAvailableKey(): GroqKeyState | null {
    if (this.keyPool.length === 0) return null;
    const now = this.nowFn();
    for (let i = 0; i < this.keyPool.length; i++) {
      const idx = (this.rrIndex + i) % this.keyPool.length;
      const candidate = this.keyPool[idx];
      if (candidate && candidate.cooldownUntilMs <= now) {
        this.rrIndex = (idx + 1) % this.keyPool.length;
        return candidate;
      }
    }
    return null;
  }

  private async callStructuredJson<T>(
    systemPrompt: string,
    userPayload: unknown,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>
  ): Promise<{ ok: true; data: T } | { ok: false; reason: string }> {
    if (this.keyPool.length === 0) {
      return { ok: false, reason: 'No Groq API keys configured' };
    }

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify(userPayload) },
    ];

    for (let attempt = 0; attempt < 2; attempt++) {
      const keyState = this.pickAvailableKey();
      if (!keyState) {
        return { ok: false, reason: 'All Groq API keys are cooling down (rate limited)' };
      }

      try {
        const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${keyState.key}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages,
            temperature: 0.15,
            response_format: { type: 'json_object' },
          }),
        });

        if (res.status === 429) {
          const retryAfterSec = Number(res.headers.get('retry-after') ?? '30');
          keyState.cooldownUntilMs =
            this.nowFn() + (Number.isFinite(retryAfterSec) ? retryAfterSec : 30) * 1000;
          continue;
        }

        if (!res.ok) {
          return { ok: false, reason: `Groq HTTP ${String(res.status)}` };
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { total_tokens?: number };
        };
        keyState.tokensUsedToday += data.usage?.total_tokens ?? 0;

        const rawContent = data.choices?.[0]?.message?.content ?? '';
        const parsedJson: unknown = JSON.parse(rawContent);
        const validated = schema.safeParse(parsedJson);

        if (validated.success) {
          return { ok: true, data: validated.data };
        }

        messages.push({ role: 'assistant', content: rawContent });
        messages.push({
          role: 'user',
          content: `Invalid JSON schema: ${validated.error.message}. Fix and return valid JSON only.`,
        });
      } catch {
        // Retry once on transient network or parse failure
      }
    }

    return { ok: false, reason: 'LLM unavailable or returned invalid JSON' };
  }

  public async classifyBatch(
    files: FileMetadataInput[],
    destinationMap: DestinationFolderSummary[],
    learnedRules: LearnedRuleSummary[]
  ): Promise<ClassificationResultItem[]> {
    if (files.length === 0) return [];
    const redactedFiles = files.map((f) => redactFileMetadata(f));

    this.onSentPayload?.({
      model: this.model,
      fileCount: redactedFiles.length,
      redactedSampleParents: redactedFiles.slice(0, 3).map((f) => f.parent),
    });

    const result = await this.callStructuredJson(
      ORGANIZE_SYSTEM_PROMPT,
      {
        files: redactedFiles,
        destinationMap: destinationMap.map((d) => ({
          path: d.relativePath,
          depth: d.depth,
          types: d.typeHistogram,
          samples: d.sampleNames.slice(0, 5),
        })),
        learnedRules,
      },
      ClassificationResponseSchema
    );

    if (result.ok) return result.data.results;
    return this.fallbackToAsk(files, result.reason);
  }

  /**
   * Answers conversational user questions about scan findings in plain English,
   * optionally recommending specific item IDs that are safe to clean inline.
   */
  public async askCompanion(params: {
    question: string;
    category?: string;
    recentMessages?: Array<{ role: 'user' | 'pip'; text: string }>;
    lastCleanSummary?: string;
    findingsContext: Array<{
      id: string;
      name: string;
      path: string;
      sizeBytes: number;
      tier: string;
      reason: string;
    }>;
  }): Promise<CompanionReply> {
    const redactedContext = params.findingsContext.slice(0, 40).map((f) => ({
      ...f,
      tierLabel: TIER_DISPLAY_LABELS[f.tier] ?? f.tier,
      path: redactUserPath(f.path),
    }));

    this.onSentPayload?.({
      model: this.model,
      fileCount: redactedContext.length,
      redactedSampleParents: redactedContext.slice(0, 3).map((f) => f.path),
    });

    const result = await this.callStructuredJson(
      COMPANION_SYSTEM_PROMPT,
      {
        question: params.question,
        category: params.category ?? 'all',
        recentMessages: (params.recentMessages ?? []).slice(-6),
        ...(params.lastCleanSummary ? { lastCleanSummary: params.lastCleanSummary } : {}),
        items: redactedContext,
      },
      CompanionReplySchema
    );

    if (result.ok) return result.data;

    // Contextual offline/no-key fallback based on the user's question & section
    const q = params.question.toLowerCase();
    const totalBytes = params.findingsContext.reduce((s, f) => s + f.sizeBytes, 0);
    const fmt = (b: number): string =>
      b >= 1024 ** 3
        ? `${(b / 1024 ** 3).toFixed(2)} GB`
        : `${(b / 1024 ** 2).toFixed(1)} MB`;
    const sorted = [...params.findingsContext].sort((a, b) => b.sizeBytes - a.sizeBytes);
    const largest = sorted[0];
    const safeItems = params.findingsContext.filter(
      (f) => f.tier === 'SAFE' || f.tier === 'REGEN'
    );
    const reviewItems = params.findingsContext.filter((f) => f.tier === 'REVIEW');

    if (q.includes('review')) {
      if (reviewItems.length === 0) {
        return {
          reply: `There are no items waiting for review in ${params.category ?? 'this section'}. Everything listed here is safe or regenerable cache.`,
          recommendedActionIds: safeItems.map((s) => s.id),
          safeToClean: safeItems.length > 0,
        };
      }
      const list = reviewItems
        .slice(0, 4)
        .map((i) => `- ${i.name} (${fmt(i.sizeBytes)}): ${i.reason}`)
        .join('\n');
      return {
        reply: `Here is why those items in ${params.category ?? 'this section'} are kept unchecked for your review:\n${list}`,
        recommendedActionIds: [],
        safeToClean: false,
      };
    }

    if (q.includes('largest') || q.includes('most space') || q.includes('biggest')) {
      const topList = sorted
        .slice(0, 3)
        .map((i) => `- ${i.name}: ${fmt(i.sizeBytes)}`)
        .join('\n');
      return {
        reply: largest
          ? `In ${params.category ?? 'this view'}, total clutter is ${fmt(totalBytes)}. The largest items are:\n${topList}`
          : `Nothing large was found in ${params.category ?? 'this section'}.`,
        recommendedActionIds: largest && largest.tier !== 'REVIEW' ? [largest.id] : [],
        safeToClean: Boolean(largest && largest.tier !== 'REVIEW'),
      };
    }

    return {
      reply: `In ${params.category ?? 'this view'}, I see ${String(
        params.findingsContext.length
      )} item(s) totaling ${fmt(totalBytes)}. ${String(
        safeItems.length
      )} can be cleaned safely anytime${
        largest ? `, with ${largest.name} (${fmt(largest.sizeBytes)}) being the biggest` : ''
      }.`,
      recommendedActionIds: safeItems.map((s) => s.id),
      safeToClean: safeItems.length > 0,
    };
  }

  /**
   * AI-driven semantic folder organization: inspects existing folder names + sample files
   * alongside scattered file names to propose where each file belongs.
   */
  public async inferFolderOrganization(params: {
    targetFolders: string[];
    existingFolders: Array<{
      path: string;
      name: string;
      parent: string;
      sampleFiles: string[];
    }>;
    scatteredFiles: Array<{
      id: string;
      name: string;
      ext: string;
      sizeBytes: number;
      currentFolder: string;
    }>;
  }): Promise<FolderInferenceItem[]> {
    if (params.scatteredFiles.length === 0) return [];

    const redactedFolders = params.existingFolders.map((d) => ({
      path: redactUserPath(d.path),
      name: d.name,
      parent: redactUserPath(d.parent),
      sampleFiles: d.sampleFiles.slice(0, 6),
    }));

    const redactedFiles = params.scatteredFiles.map((f) => ({
      ...f,
      currentFolder: redactUserPath(f.currentFolder),
    }));

    this.onSentPayload?.({
      model: this.model,
      fileCount: redactedFiles.length,
      redactedSampleParents: redactedFiles.slice(0, 3).map((f) => f.currentFolder),
    });

    const result = await this.callStructuredJson(
      INFER_FOLDER_SYSTEM_PROMPT,
      {
        targetFolders: params.targetFolders.map((t) => redactUserPath(t)),
        existingFolders: redactedFolders,
        scatteredFiles: redactedFiles,
      },
      FolderInferenceResponseSchema
    );

    if (result.ok) {
      return result.data.suggestions;
    }

    return params.scatteredFiles.map((f) => ({
      id: f.id,
      sourcePath: `${f.currentFolder}\\${f.name}`,
      suggestedFolder: f.currentFolder,
      confidence: 0,
      friendlyReason: `Need your input for "${f.name}" (${result.reason}).`,
      needsConfirmation: true,
    }));
  }

  private fallbackToAsk(
    files: FileMetadataInput[],
    reason: string
  ): ClassificationResultItem[] {
    return files.map((f) => ({
      id: f.id,
      category: 'unknown',
      action: 'ask',
      destination: null,
      newFolderSuggestion: null,
      probabilityNeeded: 0.5,
      confidence: 0,
      reason,
      question: `Where should "${f.name}" go?`,
    }));
  }
}
