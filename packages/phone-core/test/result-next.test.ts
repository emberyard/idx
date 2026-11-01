import { describe, expect, it } from 'vitest';
import type { ChatResult } from '@idx/protocol/schemas';
import { nextAction } from '../src/result-next.ts';

const base = (over: Partial<ChatResult> = {}): ChatResult => ({
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Done.', finishedAt: 1, outcome: 'done',
  files: { count: 2, add: 4, del: 1, list: [{ path: 'a.ts', add: 4, del: 1 }], diff: true }, workedMs: 1000, steps: 2,
  ...over,
});

describe('nextAction', () => {
  it('answers the question the reply ended on', () => {
    expect(nextAction(base({ detail: { happened: ['Fixed it.'], why: [], notDone: [], question: 'Change the image?', checks: [] } }))).toEqual({ kind: 'reply', question: 'Change the image?' });
  });
  it('offers the diff when files changed and the host kept one', () => {
    expect(nextAction(base())).toEqual({ kind: 'review' });
  });
  it('is done when there is no question and no diff', () => {
    expect(nextAction(base({ files: { count: 0, add: 0, del: 0, list: [], diff: false }, summaryId: null }))).toEqual({ kind: 'done' });
  });
});
