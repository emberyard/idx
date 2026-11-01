import { describe, expect, it } from 'vitest';
import { methods } from '../src/schemas/methods.js';
import { mentionedPaths, reviewContextFlags } from '../src/context-review.js';
import { CONTEXT_REVIEW } from '../src/config.js';

const at = 1_000;

describe('IDX-757 review flags', () => {
  it('flags a path that is not in the repo', () => {
    const flags = reviewContextFlags({
      text: 'Kept src/missing.ts and dropped the rest.',
      inRepo: () => false,
      memory: [],
      at,
      compaction: true,
    });
    expect(flags).toEqual([{ kind: 'missing-path', detail: 'src/missing.ts' }]);
  });

  it('flags a ticket key whose newest memory line is newer than the summary', () => {
    const flags = reviewContextFlags({
      text: 'Still working IDX-12 in src/ok.ts.',
      inRepo: () => true,
      memory: [
        { kind: 'open', text: 'IDX-12 was reopened', at: at + 5 },
        { kind: 'link', text: 'IDX-12 first seen', at: at - 5 },
      ],
      at,
      compaction: true,
    });
    expect(flags).toEqual([{ kind: 'newer-note', detail: 'IDX-12' }]);
  });

  it('flags a decision dated after the compaction', () => {
    const flags = reviewContextFlags({
      text: 'Kept src/ok.ts.',
      inRepo: () => true,
      memory: [{ kind: 'decision', text: 'Use the new pack shape', at: at + 1 }],
      at,
      compaction: true,
    });
    expect(flags).toEqual([{ kind: 'decision-after', detail: 'Use the new pack shape' }]);
  });

  it('raises no flag when the path is in the repo, the note is older, and the decision is not', () => {
    const flags = reviewContextFlags({
      text: 'Kept src/ok.ts for IDX-12.',
      inRepo: (p) => p === 'src/ok.ts',
      memory: [
        { kind: 'link', text: 'IDX-12 filed', at: at - 1 },
        { kind: 'decision', text: 'Ship it', at: at },
      ],
      at,
      compaction: true,
    });
    expect(flags).toEqual([]);
  });

  it('does not treat a decision after a fork pack as a compaction flag, and skips URLs', () => {
    expect(mentionedPaths('See https://example.com/a.ts and src/ok.ts')).toEqual(['src/ok.ts']);
    const flags = reviewContextFlags({
      text: 'Hand-off. https://example.com/a.ts',
      inRepo: () => false,
      memory: [{ kind: 'decision', text: 'Later', at: at + 10 }],
      at,
      compaction: false,
    });
    expect(flags).toEqual([]);
  });

  it('rejects a review call with the wrong shape', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(methods['session.contextReview'].params.safeParse({ projectId: id, text: 'ok', at: 1, compaction: true }).success).toBe(true);
    expect(methods['session.contextReview'].params.safeParse({ projectId: 'nope', text: 'ok', at: 1, compaction: true }).success).toBe(false);
    expect(methods['session.contextReview'].params.safeParse({ projectId: id, text: 'ok', at: -1, compaction: true }).success).toBe(false);
    expect(methods['session.contextReview'].params.safeParse({ projectId: id, text: 'x'.repeat(CONTEXT_REVIEW.textMax + 1), at: 1, compaction: true }).success).toBe(false);
    expect(methods['session.contextReview'].params.safeParse({ projectId: id, text: 'ok', at: 1, compaction: true, extra: 1 }).success).toBe(false);
    expect(methods['session.contextReview'].result.safeParse({ flags: [{ kind: 'nope', detail: 'x' }] }).success).toBe(false);
  });
});
