import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService, attentionKindFor } from '../src/attention/attention-service.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env?.cleanup());

function seedSession(id: string): void {
  env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(id);
}

describe('attentionKindFor', () => {
  it.each([
    ['needs_you', true, 'permission'],
    ['needs_you', false, 'question'],
    ['done', false, 'done'],
    ['error', false, 'error'],
    ['working', false, null],
    ['idle', true, null],
  ] as const)('%s (pending=%s) → %s', (status, pending, kind) => {
    expect(attentionKindFor(status, pending)).toBe(kind);
  });
});

describe('AttentionService', () => {
  it('raises, keeps since while unchanged, switches kind and clears', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, true);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 1000 }]);
    env.tick(50);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, true);
    expect(attention.list()[0]!.since).toBe(1000);
    attention.sync({ id: 's1', projectId: 'p1', status: 'done' }, false);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'done', since: 1050 }]);
    attention.sync({ id: 's1', projectId: 'p1', status: 'working' }, false);
    expect(attention.list()).toEqual([]);
    expect(env.eventsOf('attention.changed').map((e) => e.items.length)).toEqual([1, 1, 0]);
  });

  it('orders oldest first and dismisses', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    seedSession('s2');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's2', projectId: 'p1', status: 'error' }, false);
    env.tick(5);
    attention.sync({ id: 's1', projectId: 'p1', status: 'done' }, false);
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s2', 's1']);
    attention.dismiss('s2');
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s1']);
    attention.dismiss('missing');
    expect(env.eventsOf('attention.changed')).toHaveLength(3);
  });

  it('prefers the attention kind the driver reports, but never for idle/working', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, true, 'question');
    expect(attention.list()[0]?.kind).toBe('question');
    attention.sync({ id: 's1', projectId: 'p1', status: 'working' }, false, 'question');
    expect(attention.list()).toEqual([]);
  });

  it("treats a reported 'error' attention as needs-you whatever the status", () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    attention.sync({ id: 's1', projectId: 'p1', status: 'idle' }, false, 'error');
    expect(attention.list()[0]?.kind).toBe('error');
  });
});


describe('IDX-403 AttentionService.raise (background jobs)', () => {
  it('a failed job is an error with its line that holds until a request replaces it, a later turn ends well, or Dismiss', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    const s = { id: 's1', projectId: 'p1', status: 'idle' as const };
    attention.raise(s, 'error', 'Background job failed: python3 pull2.py');
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'error', since: 1000, summary: 'Background job failed: python3 pull2.py' }]);
    // No new turn has run: a status re-sync does not clear it.
    attention.sync({ ...s, status: 'idle' }, false);
    expect(attention.list()[0]).toMatchObject({ kind: 'error' });
    attention.sync({ ...s, status: 'needs_you' }, true);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 1000 }]);
    attention.raise({ ...s, status: 'idle' }, 'error', 'Background job failed: x');
    expect(attention.list()[0]!.kind).toBe('permission');
    attention.dismiss('s1');
    attention.raise(s, 'error', 'Background job failed: y');
    attention.dismiss('s1');
    expect(attention.list()).toEqual([]);
  });

  it('IDX-686: a later turn that ends well (send -> working -> done/idle) clears the failed-job item', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    const s = { id: 's1', projectId: 'p1', status: 'idle' as const };
    attention.raise(s, 'error', 'Background job failed: cat > cf.py');
    attention.sync({ ...s, status: 'working' }, false);
    expect(attention.list()[0]).toMatchObject({ kind: 'error' }); // mid-turn: still shown
    attention.sync({ ...s, status: 'done' }, false);
    expect(attention.list()).toMatchObject([{ kind: 'done' }]); // the turn's own New reply mark; no error, no summary
    expect(attention.list()[0]!.summary).toBeUndefined();
    // Same via idle.
    attention.raise({ ...s, status: 'idle' }, 'error', 'Background job failed: again');
    attention.sync({ ...s, status: 'working' }, false);
    attention.sync({ ...s, status: 'idle' }, false);
    expect(attention.list()).toEqual([]);
  });

  it('IDX-686: clearing the failed-job item is broadcast, so the sidebar, Needs you and phone alerts drop the error at once', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    const s = { id: 's1', projectId: 'p1', status: 'idle' as const };
    attention.raise(s, 'error', 'Background job failed: cat > cf.py');
    attention.sync({ ...s, status: 'working' }, false);
    attention.sync({ ...s, status: 'done' }, false);
    const last = env.eventsOf('attention.changed').at(-1)!;
    expect(last.items.some((a) => a.kind === 'error')).toBe(false);
    expect(last.items).toMatchObject([{ sessionId: 's1', kind: 'done' }]);
  });

  it('IDX-686: a job that fails during a running turn is not cleared by that same turn; a failed turn does not clear it', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    const s = { id: 's1', projectId: 'p1' };
    attention.raise({ ...s, status: 'working' }, 'error', 'Background job failed: a');
    attention.sync({ ...s, status: 'working' }, false);
    attention.sync({ ...s, status: 'done' }, false);
    expect(attention.list()[0]).toMatchObject({ kind: 'error', summary: 'Background job failed: a' });
    // A next turn that itself fails keeps an error item, but not the job's line.
    attention.sync({ ...s, status: 'working' }, false);
    attention.sync({ ...s, status: 'error' }, false, 'error');
    expect(attention.list()[0]).toMatchObject({ kind: 'error' });
    expect(attention.list()[0]).not.toHaveProperty('summary'); // ticket 1921: a new item, so it notifies
  });

  it('a finished job is only the quiet done mark: never over another item, never while the chat works', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    seedSession('s1');
    const attention = new AttentionService(env.deps);
    attention.raise({ id: 's1', projectId: 'p1', status: 'working' }, 'done');
    expect(attention.list()).toEqual([]);
    attention.raise({ id: 's1', projectId: 'p1', status: 'idle' }, 'done');
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'done', since: 1000 }]);
    attention.sync({ id: 's1', projectId: 'p1', status: 'needs_you' }, false);
    attention.raise({ id: 's1', projectId: 'p1', status: 'needs_you' }, 'done');
    expect(attention.list()[0]!.kind).toBe('question');
  });
});
