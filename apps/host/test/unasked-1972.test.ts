import { describe, expect, it, vi } from 'vitest';
import { PASSING_RETRY } from '@idx/protocol/config-passing-retry';
import { LIMIT_CARD } from '@idx/protocol/config';
import { PassingRetry } from '../src/sessions/passing-retry.js';
import { LimitResumeService } from '../src/sessions/resume-at-reset.js';

// ticket 1972: automatic sends are paced, and "carrying on" covers the send itself.
describe('unasked sends', () => {
  it('sends a few continues per check and leaves the rest waiting', () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ session_id: `s${i}`, profile_id: 'p', reset_at: 1_000, text: 'go', tries: 0, state: 'waiting' }));
    const db = {
      prepare: (sql: string) => ({
        all: () => (sql.includes("state = 'waiting' AND reset_at <=") ? rows.filter((r) => r.state === 'waiting') : []),
        run: (_now: number, id?: string) => {
          if (!sql.startsWith("UPDATE limit_resumes SET state = 'sent'")) return { changes: 0 };
          rows.find((r) => r.session_id === id)!.state = 'sent';
          return { changes: 1 };
        },
        get: () => undefined,
      }),
    };
    const send = vi.fn(() => new Promise(() => undefined));
    const svc = new LimitResumeService({
      db: db as never, now: () => 10_000_000, session: (id) => ({ id, projectId: 'x', profileId: 'p', kind: 'claude', status: 'idle', archived: false }),
      pendingApprovals: () => 0, send, autoOn: () => true, changed: () => undefined, log: () => undefined, roomFor: () => 20,
    });
    expect(svc.tick()).toHaveLength(LIMIT_CARD.resume.perCheck);
    expect(svc.running()).toHaveLength(LIMIT_CARD.resume.perCheck);
    expect(rows.filter((r) => r.state === 'waiting')).toHaveLength(8 - LIMIT_CARD.resume.perCheck);
  });

  it('arms nothing by itself on a billed account, and stops an automatic wait there', () => {
    const stopped: string[] = [];
    let row: Record<string, unknown> | undefined = { session_id: 's', profile_id: 'p', reset_at: 1_000, text: 'go', tries: 0, state: 'waiting', source: 'auto' };
    const writes: string[] = [];
    const db = {
      prepare: (sql: string) => ({
        all: () => (sql.includes("state = 'waiting' AND reset_at <=") && row ? [row] : []),
        run: (reason?: unknown) => { writes.push(sql); if (sql.startsWith("UPDATE limit_resumes SET state = 'stopped'")) stopped.push(String(reason)); return { changes: 0 }; },
        get: () => undefined,
      }),
    };
    const send = vi.fn(async () => undefined);
    const svc = new LimitResumeService({
      db: db as never, now: () => 10_000_000, session: (id) => ({ id, projectId: 'x', profileId: 'p', kind: 'gemini', status: 'idle', archived: false }),
      pendingApprovals: () => 0, send, autoOn: () => true, metered: () => true, changed: () => undefined, log: () => undefined,
    });
    expect(svc.tick()).toEqual([]);
    expect(stopped).toEqual([LIMIT_CARD.copy.stopped.metered]);
    row = undefined;
    writes.length = 0;
    svc.limitHit('s', { resetsAt: 20_000_000, ts: 10_000_000 });
    expect(writes.some((w) => w.includes('INSERT INTO limit_resumes'))).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('is still carrying while Continue is being sent, and a cancel by the person says so', async () => {
    vi.useFakeTimers();
    let done: () => void = () => undefined;
    const gaveUp = vi.fn();
    const retry = new PassingRetry({
      now: () => Date.now(), log: () => undefined, stillWanted: () => true, carryOn: () => new Promise<void>((r) => { done = r; }),
      changed: () => undefined, gaveUp, read: () => undefined, write: () => undefined,
    });
    retry.failed('a', 'overloaded');
    await vi.advanceTimersByTimeAsync(PASSING_RETRY.delaysMs[0]!);
    expect(retry.isWaiting('a')).toBe(false);
    expect(retry.isCarrying('a')).toBe(true);
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(retry.isCarrying('a')).toBe(false);
    retry.failed('b', 'overloaded');
    retry.drop('b');
    expect(gaveUp).toHaveBeenCalledWith('b', true);
    vi.useRealTimers();
  });
});
