import { describe, expect, it } from 'vitest';
import { CONTEXT_CHANGES, LABS } from '../src/config.js';
import { contextChangePhrases, diffContextSnapshots, formatTokenDelta } from '../src/context-changes.js';
import { ContextDiff, ContextSnapshot, type ContextSnapshot as Snap } from '../src/schemas/context-changes.js';

const snap = (over: Partial<Snap> = {}): Snap => ContextSnapshot.parse({
  sessionId: 's1', at: 1, reason: 'turn', cli: 'claude',
  usedTokens: 40_000, maxTokens: 200_000,
  slices: [
    { key: 'messages', tokens: 10_000 },
    { key: 'skills', tokens: 1000, items: ['explain'] },
    { key: 'rules', tokens: 500, items: ['/repo/CLAUDE.md'] },
    { key: 'mcp', tokens: 2000, items: ['github'] },
  ],
  files: [{ path: '/repo/CLAUDE.md', mtimeMs: 10 }],
  memoryIds: ['m1'],
  compactionSummary: null,
  ...over,
});

describe('IDX-757 diffContextSnapshots', () => {
  it('the first reading has no deltas', () => {
    const d = diffContextSnapshots(null, snap());
    expect(ContextDiff.safeParse(d).success).toBe(true);
    expect(d.hasPrevious).toBe(false);
    expect(d.tokenDelta).toBeNull();
    expect(contextChangePhrases(snap(), d, 'Claude Code').details).toEqual([CONTEXT_CHANGES.noEarlier]);
  });

  it('a later reading names the token delta, an edited file, an added skill and a memory line', () => {
    const next = snap({
      at: 2, reason: 'compaction', usedTokens: 46_100, compactionSummary: 'Kept the review.',
      slices: [
        { key: 'messages', tokens: 16_100 },
        { key: 'skills', tokens: 3200, items: ['explain', 'review'] },
        { key: 'rules', tokens: 500, items: ['/repo/CLAUDE.md'] },
        { key: 'mcp', tokens: 2000, items: ['github'] },
      ],
      files: [{ path: '/repo/CLAUDE.md', mtimeMs: 20 }],
      memoryIds: ['m1', 'm2'],
    });
    const d = diffContextSnapshots(snap(), next);
    expect(d.tokenDelta).toBe(6100);
    expect(formatTokenDelta(6100)).toBe('+6.1k');
    expect(d.filesEdited).toEqual(['/repo/CLAUDE.md']);
    expect(d.slices.find((s) => s.key === 'skills')?.added).toEqual(['review']);
    expect(d.slices.find((s) => s.key === 'mcp')?.delta).toBe(0);
    expect(d.memoryAdded).toEqual(['m2']);
    expect(d.compacted).toBe(true);
    const phrases = contextChangePhrases(next, d, 'Claude Code');
    expect(phrases.rows.find((r) => r.key === 'messages')?.since).toBe('+6.1k');
    expect(phrases.rows.find((r) => r.key === 'rules')?.since).toBe('CLAUDE.md edited');
    expect(phrases.rows.find((r) => r.key === 'skills')?.since).toBe('1 added');
    expect(phrases.rows.find((r) => r.key === 'mcp')?.since).toBe('same');
    expect(phrases.details).toEqual(['CLAUDE.md edited · memory file', 'Skill added · review', 'Memory line added']);
    expect(JSON.stringify(phrases)).not.toContain('Kept the review.');
  });

  it('a CLI that reports no breakdown says so, and does not invent rows', () => {
    const bare = snap({ slices: null, files: null, memoryIds: null, usedTokens: null, maxTokens: null, cli: 'gemini' });
    const d = diffContextSnapshots(null, bare);
    expect(d.notReported).toEqual(['tokens', 'slices', 'files', 'memory']);
    expect(contextChangePhrases(bare, d, 'Gemini CLI').note).toBe('Not reported by Gemini CLI.');
    expect(contextChangePhrases(bare, d, 'Gemini CLI').rows).toEqual([]);
  });

  it('the Labs switch ships off', () => {
    expect(LABS.features.find((f) => f.id === CONTEXT_CHANGES.labId)).toMatchObject({ name: 'Context changes', ships: 'off' });
  });
});
