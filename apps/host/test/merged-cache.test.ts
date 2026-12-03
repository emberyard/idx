import { describe, expect, it } from 'vitest';
import { DAY_MS } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { ChatRecapReader } from '../src/recap/chat-recap.js';
import { SharedResult } from '../src/recap/merged-cache.js';

/** IDX-1642: session.mergedPrs must never hold the event loop, must share one computation and must fall back to the last value. */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const opts = { ttlMs: 1_000, timeoutMs: 300 };

describe('SharedResult', () => {
  it('returns control to the event loop at once while the work is pending', async () => {
    const r = new SharedResult<number[]>(async () => { await sleep(3_000); return [1]; }, [], Date.now, { ttlMs: 1_000, timeoutMs: 10_000 });
    const t0 = Date.now();
    const pending = r.get();
    const fired = await new Promise<number>((res) => setTimeout(() => res(Date.now() - t0), 20));
    expect(fired).toBeLessThan(100);
    void pending;
  });

  it('shares one computation between concurrent callers and caches it for the ttl', async () => {
    let calls = 0; let t = 0;
    const r = new SharedResult<number>(async () => { calls++; await sleep(20); return calls; }, 0, () => t, opts);
    const all = await Promise.all([r.get(), r.get(), r.get(), r.get()]);
    expect(all).toEqual([1, 1, 1, 1]);
    expect(await r.get()).toBe(1);
    expect(calls).toBe(1);
    t = 5_000;
    expect(await r.get()).toBe(2);
  });

  it('on timeout answers with the last good value, and on error too', async () => {
    let mode: 'ok' | 'slow' | 'fail' = 'ok'; let t = 0;
    const r = new SharedResult<string>(async (signal) => {
      if (mode === 'fail') throw new Error('boom');
      if (mode === 'slow') { await sleep(2_000); return signal.aborted ? 'late' : 'slow'; }
      return 'good';
    }, 'empty', () => t, opts);
    expect(await r.get()).toBe('good');
    t = 5_000; mode = 'slow';
    const t0 = Date.now();
    expect(await r.get()).toBe('good');
    expect(Date.now() - t0).toBeLessThan(1_000);
    t = 10_000; mode = 'fail';
    expect(await r.get()).toBe('good');
  });

  it('starts empty when nothing worked yet', async () => {
    const r = new SharedResult<string[]>(async () => { throw new Error('x'); }, [], Date.now, opts);
    expect(await r.get()).toEqual([]);
  });
});

describe('mergedChatsYielding', () => {
  it('gives the same answer as mergedChats and lets timers run between chats', async () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('11111111-1111-4111-8111-111111111111', 'p', '/a', 'repo', 1, 1)").run();
    const s = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived, preview) VALUES (?, '11111111-1111-4111-8111-111111111111', 'personal', 'claude', 't', 'idle', 1, 1, ?, ?, '')");
    const m = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
    let n = 0;
    for (let i = 0; i < 40; i++) {
      s.run(`s${i}`, 100 * DAY_MS, i === 39 ? 1 : 0);
      if (i % 2 === 0) {
        m.run(`m${++n}`, `s${i}`, 'assistant', JSON.stringify([{ type: 'tool_use', id: `u${i}`, name: 'Bash', input: { command: 'gh pr merge 9 --squash' } }]), 5);
        m.run(`m${++n}`, `s${i}`, 'user', JSON.stringify([{ type: 'tool_result', id: `u${i}`, output: '', isError: false }]), 6);
      }
    }
    const reader = new ChatRecapReader(db);
    let ticks = 0;
    const iv = setInterval(() => { ticks++; }, 0);
    const got = await reader.mergedChatsYielding();
    clearInterval(iv);
    const key = (x: { sessionId: string }, y: { sessionId: string }): number => x.sessionId.localeCompare(y.sessionId);
    expect([...got].sort(key)).toEqual([...reader.mergedChats()].sort(key));
    expect(got.length).toBe(20);
    expect(ticks).toBeGreaterThan(0);
    const ctl = new AbortController(); ctl.abort();
    expect(await reader.mergedChatsYielding(ctl.signal)).toEqual([]);
  });
});
