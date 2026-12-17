import { describe, expect, it } from 'vitest';
import type { ChatResult } from '@idx/protocol/schemas';
import { cardsFromResults } from '../src/results.ts';

const r = (over: Partial<ChatResult>): ChatResult => ({
  sessionId: 's1', projectId: 'p', replyId: 'm1', summaryId: null, spokenSummary: 'Fixed it.', finishedAt: 5, outcome: 'done',
  files: { count: 1, add: 2, del: 1, list: [{ path: 'a.ts', add: 2, del: 1 }], diff: false }, workedMs: null, steps: null, ...over,
});

describe('ticket 1819: cardsFromResults (one session.results call instead of one read per chat)', () => {
  it('maps a result to the card the Results screen draws, keyed by chat', () => {
    expect(cardsFromResults([r({})])).toEqual({ s1: { sessionId: 's1', messageId: 'm1', at: 5, summary: 'Fixed it.', files: [{ path: 'a.ts', add: 2, del: 1 }] } });
  });
  it('leaves out a turn with no written answer and keeps the first (newest) result of a chat', () => {
    const out = cardsFromResults([r({ sessionId: 's2', replyId: null }), r({ finishedAt: 9 }), r({ finishedAt: 3 })]);
    expect(Object.keys(out)).toEqual(['s1']);
    expect(out.s1!.at).toBe(9);
  });
});
