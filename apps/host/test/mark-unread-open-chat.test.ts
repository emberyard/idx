import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { OpenChatHub } from '../src/open-chat.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

/** ticket 1879: the host's half of Mark unread, and of asking the app to show a chat. */

let env: TestEnv;
afterEach(() => { env?.cleanup(); vi.useRealTimers(); });

const chat = (status: 'idle' | 'done' | 'working' | 'needs_you' = 'idle') => ({ id: 's1', projectId: 'p1', status });
function setup() {
  env = makeTestEnv();
  seedProject(env.deps.db);
  env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run();
  return new AttentionService(env.deps);
}

describe('AttentionService.markUnread', () => {
  it('gives a quiet chat its New reply mark, holds it against re-syncs and a restart, until it is dismissed', () => {
    const attention = setup();
    expect(attention.markUnread(chat())).toBe(true);
    attention.sync(chat(), false);
    expect(attention.list()).toEqual([{ sessionId: 's1', projectId: 'p1', kind: 'done', since: 1000, marked: true }]);
    expect(new AttentionService(env.deps).list()[0]).toMatchObject({ marked: true });
    attention.dismiss('s1');
    expect(attention.list()).toEqual([]);
    attention.sync(chat('done'), false);
    expect(attention.list()[0]?.marked).toBeUndefined();
  });

  it('refuses a chat that works or waits, and a request or a new turn takes the mark over', () => {
    const attention = setup();
    expect(attention.markUnread(chat('working'))).toBe(false);
    expect(attention.markUnread(chat('needs_you'))).toBe(false);
    attention.sync(chat(), false, 'error');
    expect(attention.markUnread(chat())).toBe(false);
    attention.dismiss('s1');
    attention.markUnread(chat());
    attention.sync(chat('needs_you'), true);
    expect(attention.list()[0]).toMatchObject({ kind: 'permission' });
    expect(attention.list()[0]?.marked).toBeUndefined();
    attention.sync(chat('working'), false);
    expect(attention.list()).toEqual([]);
  });
});

describe('OpenChatHub', () => {
  it('waits for what the app did, and says unconfirmed when it never answers', async () => {
    vi.useFakeTimers();
    const sent: Array<{ requestId: string }> = [];
    let n = 0;
    const hub = new OpenChatHub({ broadcast: (e) => { sent.push(e); }, timeoutMs: 50, newId: () => `r${++n}` });
    const first = hub.ask({ projectId: 'p1', sessionId: 's1' });
    hub.answer(sent[0]!.requestId, 'noticed');
    expect(await first).toBe('noticed');
    const second = hub.ask({ projectId: 'p1' });
    await vi.advanceTimersByTimeAsync(51);
    expect(await second).toBe('unconfirmed');
  });
});
