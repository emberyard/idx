import { HEALTH } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import { chatTimeline } from '../src/health/chat-timeline.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory } from '../src/search/project-memory.js';

/** IDX-1679: no read of one chat's messages returns every row at once. A db whose statements record the largest `all()` answer on `messages`. */
function watched(): { db: Db; maxRows: () => number } {
  const database = openDatabase(':memory:');
  database.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'alpha', '/tmp/nope', 'repo', 1, 1)").run();
  database.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES ('s1', 'p1', 'personal', 'claude', 'Big', 'idle', 1, 1, 50, 0)").run();
  const ins = database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  database.transaction(() => {
    for (let i = 0; i < 1500; i++) {
      const user = i % 2 === 0;
      const parts = user ? [{ type: 'text', text: `ask ${i}` }] : [{ type: 'text', text: `answer ${i}` }, ...(i % 10 === 1 ? [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: {} }, { type: 'tool_result', id: `t${i}`, isError: true, content: 'x' }] : [])];
      ins.run(`m${i}`, 's1', user ? 'user' : 'assistant', JSON.stringify(parts), 100 + Math.floor(i / 3));
    }
  })();
  let max = 0;
  const proxy = new Proxy(database, {
    get(target, prop) {
      if (prop !== 'prepare') { const v = Reflect.get(target, prop, target) as unknown; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v; }
      return (sql: string) => {
        const st = target.prepare(sql);
        if (!/FROM messages/i.test(sql) || /COUNT\(|MAX\(/i.test(sql)) return st;
        return new Proxy(st, { get(t, p) {
          const v = Reflect.get(t, p, t) as unknown;
          if (p !== 'all') return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
          return (...a: unknown[]) => { const rows = (v as (...x: unknown[]) => unknown[]).apply(t, a); max = Math.max(max, rows.length); return rows; };
        } });
      };
    },
  }) as Db;
  return { db: proxy, maxRows: () => max };
}

describe('IDX-1679 a huge chat is never read in one step', () => {
  it('reading a window of turns loads only that window', () => {
    const { db, maxRows } = watched();
    const memory = new ProjectMemory({ db, search: new ChatSearchIndex(db), embeddingsOn: () => false });
    const out = memory.readChat('s1', { projectMemory: true }, { chatId: 's1', from: 1000, count: 3 }) as { turns: Array<{ index: number; text: string }> };
    expect(out.turns.map((t) => [t.index, t.text])).toEqual([[1000, 'ask 1000'], [1001, 'answer 1001'], [1002, 'ask 1002']]);
    expect(maxRows()).toBeLessThanOrEqual(3);
  });

  it('the chat timeline is built from pages and gives the same events', () => {
    const { db, maxRows } = watched();
    const t = chatTimeline(db, 's1');
    expect(maxRows()).toBeLessThanOrEqual(500);
    expect(t.truncated).toBe(true);
    expect(t.events).toHaveLength(HEALTH.timeline.maxEvents);
    expect(t.events[t.events.length - 1]!.ts).toBe(100 + Math.floor(1499 / 3));
    expect(t.events.some((e) => e.kind === 'tool_failure' && e.subject === 'Bash')).toBe(true);
  });
});
