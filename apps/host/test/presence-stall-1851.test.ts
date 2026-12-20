import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { EventReader } from '../src/events/event-reader.js';

// Ticket 1851: the idle sweep, the Running list and the event feed re-read every message text of a big chat on each tick, which held the
// host's event loop for seconds (logged as "blocked inside time.presence"). The busy scans are now remembered, and the feed's tool scan
// looks back a bounded window after its first pass. Same answers, far less work.
const NOW = Date.now();
const BIG = 'x'.repeat(2000);

function seedBig(rows: number) {
  const db = openDatabase(':memory:');
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c1', 'p1', 'personal', 'claude', 'c', 'idle', 1, 1, ?)`).run(NOW);
  const ins = db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 'c1', 'assistant', ?, ?)`);
  db.exec('BEGIN');
  for (let i = 0; i < rows; i += 1) ins.run(`m${i}`, JSON.stringify([{ type: 'text', text: BIG }]), NOW - 10_000_000 + i);
  db.exec('COMMIT');
  return { db, store: new SessionStore(db) };
}
const time = (fn: () => unknown): number => { const t = performance.now(); fn(); return performance.now() - t; };

describe('busy scans stay cheap on a big chat (ticket 1851)', () => {
  it('a repeated schedule / running-task check is served from memory and still sees a new row', () => {
    const { db, store } = seedBig(40_000);
    const first = time(() => store.scheduleMessages('c1'));
    const firstTasks = time(() => store.hasRunningTasks('c1'));
    expect(first).toBeGreaterThan(0);
    expect(firstTasks).toBeGreaterThan(0);
    // The sweep asks for every live chat on every tick: the next ones cost almost nothing.
    const again = time(() => { for (let i = 0; i < 50; i += 1) { store.scheduleMessages('c1'); store.hasRunningTasks('c1'); } });
    expect(again).toBeLessThan(25);
    expect(store.scheduleMessages('c1')).toEqual([]);
    expect(store.hasRunningTasks('c1')).toBe(false);
    // A new scheduling call is seen at once (the cache is keyed on the chat's newest row).
    db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('sched', 'c1', 'assistant', ?, ?)`)
      .run(JSON.stringify([{ type: 'tool_use', id: 't1', name: 'CronCreate', input: {} }]), NOW);
    expect(store.scheduleMessages('c1').map((m) => m.id)).toEqual(['sched']);
  });
});

describe('the event feed tool scan is bounded after its first pass (ticket 1851)', () => {
  it('reads old tool rows only when asked to, and always the recent ones', () => {
    const db = openDatabase(':memory:');
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c1', 'p1', 'personal', 'claude', 'c', 'idle', 1, 1, ?)`).run(NOW);
    const put = (id: string, ts: number, parts: unknown[]) => db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 'c1', 'assistant', ?, ?)`).run(id, JSON.stringify(parts), ts);
    const pair = (k: string, ts: number) => {
      put(`u${k}`, ts, [{ type: 'tool_use', id: `t${k}`, name: 'Read', input: { file_path: '/x/p1/a.ts' } }]);
      put(`r${k}`, ts + 5, [{ type: 'tool_result', id: `t${k}`, isError: false }]);
    };
    pair('old', NOW - 20 * 3_600_000);
    pair('new', NOW - 60_000);
    const reader = new EventReader({ db });
    const ids = (evs: ReturnType<EventReader['read']>) => evs.filter((e) => e.event.kind === 'tool').map((e) => e.event.id).sort();
    const from = NOW - 24 * 3_600_000;
    expect(ids(reader.read(from, NOW + 1))).toEqual(['tool:c1:tnew', 'tool:c1:told']);
    expect(ids(reader.read(from, NOW + 1, NOW - 6 * 3_600_000))).toEqual(['tool:c1:tnew']);
  });
});
