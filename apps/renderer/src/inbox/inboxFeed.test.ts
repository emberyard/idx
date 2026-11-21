import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { describe, expect, it } from 'vitest';
import type { NeedsYouEntry } from '../store/attention';
import { feedOf, isLongRun } from './inboxFeed';

const need = (id: string, projectId: string, since: number): NeedsYouEntry => ({ sessionId: id, projectId, since } as NeedsYouEntry);

describe('inbox feed', () => {
  it('a short finished reply is not a long run; ten minutes is', () => {
    expect(isLongRun({ outcome: 'done', workedMs: 60_000 })).toBe(false);
    expect(isLongRun({ outcome: 'done', workedMs: ATTENTION_INBOX.longRunMs })).toBe(true);
    expect(isLongRun({ outcome: 'failed', workedMs: ATTENTION_INBOX.longRunMs })).toBe(false);
    expect(isLongRun({ outcome: 'done', workedMs: null })).toBe(false);
  });

  it('groups by project, newest first, and does not repeat a chat that already needs you', () => {
    const rows = feedOf({
      needs: [need('old', 'a', 10), need('new', 'b', 50)],
      results: [
        { sessionId: 'old', projectId: 'a', finishedAt: 90, outcome: 'done', workedMs: ATTENTION_INBOX.longRunMs, spokenSummary: 'skip' },
        { sessionId: 'long', projectId: 'a', finishedAt: 40, outcome: 'done', workedMs: ATTENTION_INBOX.longRunMs, spokenSummary: 'Renamed it.' },
        { sessionId: 'short', projectId: 'b', finishedAt: 80, outcome: 'done', workedMs: 60_000, spokenSummary: 'no' },
      ],
      limits: [
        { sessionId: 'new', projectId: 'b', state: 'waiting', since: 70 },
        { sessionId: 'lim', projectId: 'b', state: 'waiting', since: 30 },
        { sessionId: 'sent', projectId: 'b', state: 'sent', since: 100 },
      ],
      workers: [
        { childId: 'c1', mainId: 'lead', projectId: 'a', task: 'wait', state: 'queued', createdAt: 60 },
        { childId: 'c2', mainId: 'lead', sessionId: 'new', projectId: 'b', task: 'dup', state: 'needs_you', createdAt: 99 },
      ],
    });
    expect(rows.map((r) => r.id)).toEqual(['worker:c1', 'long:long', 'old', 'new', 'limit:lim']);
    expect(rows.find((r) => r.id === 'long:long')?.body).toBe('Renamed it.');
    expect(rows.find((r) => r.id === 'worker:c1')?.sessionId).toBe('lead');
  });
});
