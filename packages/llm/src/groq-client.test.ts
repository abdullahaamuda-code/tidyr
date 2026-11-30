import { describe, expect, it } from 'vitest';
import { GroqClient } from './groq-client.js';
import { isSecretFileName, redactUserPath } from './privacy.js';
import type { FileMetadataInput } from './schemas.js';

describe('packages/llm privacy and GroqClient', () => {
  it('redacts Windows username and detects secret filenames', () => {
    expect(redactUserPath('C:\\Users\\alice\\Downloads\\notes', 'alice')).toBe(
      'C:~\\Downloads\\notes'
    );
    expect(isSecretFileName('.env.local')).toBe(true);
    expect(isSecretFileName('app-release.jks')).toBe(true);
    expect(isSecretFileName('report.pdf')).toBe(false);
  });

  it('rotates keys on 429 and tracks sent payload metadata', async () => {
    const authHeaders: string[] = [];
    const sentPayloads: number[] = [];

    const client = new GroqClient({
      keys: ['k1', 'k2'],
      onSentPayload: (summary) => {
        sentPayloads.push(summary.fileCount);
      },
      fetchFn: (_url, init) => {
        const headers = init?.headers as Record<string, string>;
        authHeaders.push(headers['Authorization'] ?? '');
        if (headers['Authorization'] === 'Bearer k1') {
          return Promise.resolve(
            new Response('rate limited', { status: 429, headers: { 'retry-after': '60' } })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      results: [
                        {
                          id: 'f1',
                          category: 'document',
                          action: 'move',
                          destination: 'Documents',
                          newFolderSuggestion: null,
                          probabilityNeeded: 0.9,
                          confidence: 0.92,
                          reason: 'Looks like a document',
                          question: null,
                        },
                      ],
                    }),
                  },
                },
              ],
              usage: { total_tokens: 120 },
            }),
            { status: 200 }
          )
        );
      },
    });

    const files: FileMetadataInput[] = [
      {
        id: 'f1',
        name: 'notes.dat',
        ext: '.dat',
        sizeBytes: 100,
        modified: '2026-11-28T00:00:00.000Z',
        parent: 'C:\\Users\\alice\\Downloads',
      },
    ];

    const res = await client.classifyBatch(files, [], []);
    expect(authHeaders).toEqual(['Bearer k1', 'Bearer k2']);
    expect(sentPayloads).toEqual([1]);
    expect(res[0]?.destination).toBe('Documents');
  });

  it('degrades gracefully to ask on LLM outage or invalid JSON', async () => {
    const client = new GroqClient({
      keys: ['k1'],
      fetchFn: () => Promise.resolve(new Response('not json', { status: 200 })),
    });

    const res = await client.classifyBatch(
      [
        {
          id: 'f9',
          name: 'mystery.bin',
          ext: '.bin',
          sizeBytes: 500,
          modified: '2026-11-28T00:00:00.000Z',
          parent: 'C:\\Users\\alice\\Downloads',
        },
      ],
      [],
      []
    );

    expect(res[0]?.action).toBe('ask');
    expect(res[0]?.confidence).toBe(0);
  });
});
