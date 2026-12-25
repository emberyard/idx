import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { latestCompactSummary } from '@idx/adapter-claude';
import { RECAP } from '@idx/protocol/config';
import type { ContextEntry } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { handoffExtras } from '../src/recap/handoff-extras.js';
import { RulesService } from '../src/rules/rules-service.js';
import { SessionStore } from '../src/sessions/session-store.js';

function seed() {
  const db = openDatabase(':memory:');
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1), ('p2', 'q', '/x/p2', 'repo', 1, 1)`).run();
  for (const [id, p] of [['c1', 'p1'], ['c2', 'p2']]) db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 1)`).run(id, p, id);
  let n = 0;
  const say = (chat: string, role: string, text: string) => {
    n += 1;
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m${n}`, chat, role, JSON.stringify([{ type: 'text', text }]), n);
  };
  return { db, store: new SessionStore(db), say };
}

describe('ticket 1936 long chats', () => {
  it('keeps the Up history current from the rows added since, per project', async () => {
    const { store, say } = seed();
    say('c1', 'user', 'first'); say('c1', 'assistant', 'reply'); say('c1', 'user', 'second');
    expect(await store.promptHistory('p1', 10)).toEqual(['second', 'first']);
    say('c2', 'user', 'other project'); say('c1', 'user', 'first'); say('c1', 'user', 'third');
    expect(await store.promptHistory('p1', 10)).toEqual(['third', 'first', 'second']);
    expect(await store.promptHistory('p1', 2)).toEqual(['third', 'first']);
    expect(store.userRows('c1').map((m) => m.id)).toEqual(['m1', 'm3', 'm5', 'm6']);
  });

  it('searches one chat only when asked, with and without the index', () => {
    const { store, say } = seed();
    say('c1', 'user', 'the green lamp'); say('c2', 'user', 'the green door');
    expect(store.searchMessages('green', { limit: 9, radius: 20, sessionId: 'c1' }).map((h) => h.sessionId)).toEqual(['c1']);
    expect(store.searchMessages('green', { limit: 9, radius: 20 })).toHaveLength(2);
  });

  it('owes the rules again after a compaction until they are sent', () => {
    const { db } = seed();
    const rules = new RulesService({ db, now: () => 1, settings: { get: () => ({}) as never } });
    expect(rules.due('c1')).toBe(false);
    rules.markDue('c1'); rules.markDue('c1');
    expect(rules.due('c1')).toBe(true);
    rules.clearDue('c1');
    expect(rules.due('c1')).toBe(false);
  });

  it('reads the newest compaction summary from the end of a transcript, across chunk edges', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idx-1936-')), 't.jsonl');
    const summary = (text: string) => JSON.stringify({ type: 'user', isCompactSummary: true, message: { content: text } });
    const talk = JSON.stringify({ type: 'user', message: { content: 'a line about "isCompactSummary" — ünïcode '.repeat(3) } });
    writeFileSync(file, [summary('old'), talk, summary('new ünïcode summary'), talk, talk].join('\n') + '\n');
    for (const chunk of [7, 64, 1 << 20]) expect(await latestCompactSummary(file, chunk)).toBe('new ünïcode summary');
    writeFileSync(file, `${talk}\n`);
    expect(await latestCompactSummary(file, 16)).toBeNull();
    expect(await latestCompactSummary(`${file}.gone`)).toBeNull();
  });

  it('carries the summary and the decisions in a hand-off, the person’s own lines first', () => {
    const entry = (kind: string, text: string, over: Partial<ContextEntry> = {}) => ({ kind, text, origin: 'observed', pinned: false, writtenAt: 1, ...over }) as ContextEntry;
    const x = handoffExtras([entry('file', 'a.ts'), entry('decision', 'use sqlite'), entry('command', 'ls'), entry('state', 'mine', { origin: 'user' }), entry('open', 'x'.repeat(999), { pinned: true })], '  what happened  ');
    expect(x.compactSummary).toBe('what happened');
    expect(x.notes!.slice(1)).toEqual(['mine', 'use sqlite']);
    expect(x.notes![0]).toHaveLength(RECAP.handoffNoteChars);
    expect(handoffExtras([], null)).toEqual({});
  });
});

/** ticket 1989: the single query the paged first read replaces, as the reference. */
const oldHistory = (db: ReturnType<typeof openDatabase>, project: string, limit: number) => {
  const rows = db.prepare(`SELECT m.parts FROM messages m JOIN sessions s ON s.id = m.session_id
    WHERE s.project_id = ? AND ((m.role = 'user' AND m.parent_tool_use_id IS NULL) OR m.id LIKE 'shell:%') ORDER BY m.ts DESC, m.rowid DESC LIMIT 2000`).all(project) as Array<{ parts: string }>;
  const out = new Set<string>();
  for (const r of rows) {
    const parts = JSON.parse(r.parts) as Array<{ type: string; text?: string; command?: string }>;
    const ran = parts.find((p) => p.type === 'shell');
    const text = ran ? `!${ran.command!.trim()}` : parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    if (text && text.length <= 8000 && !/^<(local-command|command-|system-reminder|bash-)/.test(text)) out.add(text);
    if (out.size >= limit) break;
  }
  return [...out];
};

describe('ticket 1989 first read of the Up history', () => {
  function many(chats: number, rows: number, words: number) {
    const { db } = seed();
    const chat = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1, ?)`);
    for (let i = 0; i < chats; i++) chat.run(`x${i}`, i % 5 === 0 ? 1 : 0);
    const put = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)');
    let seed_ = 7;
    const rnd = (n: number) => { seed_ = (seed_ * 48271) % 2147483647; return seed_ % n; };
    db.transaction(() => {
      for (let i = 0; i < rows; i++) {
        const kind = rnd(10);
        const text = kind === 0 ? '<system-reminder>x' : `p${rnd(words)}`;
        const parts = kind === 1 ? [{ type: 'shell', command: `ls ${rnd(9)}`, cwd: '/x', status: 'done', output: '', startedAt: 1, context: 'sent' }] : [{ type: 'text', text }];
        // Times repeat within and across chats, so the rowid tie-break is exercised.
        put.run(kind === 1 ? `shell:${i}` : `r${i}`, `x${rnd(chats)}`, kind === 1 ? 'system' : kind < 6 ? 'user' : 'assistant', JSON.stringify(parts), rnd(rows / 3), kind === 2 ? 'tool' : null);
      }
    })();
    return { db, store: new SessionStore(db), put };
  }

  it('answers as the one query did, with many chats, ties and more rows than it scans', async () => {
    for (const [chats, rows, words] of [[1, 500, 40], [60, 3000, 100_000], [200, 9000, 150], [40, 9000, 100_000]] as const) {
      const { db, store } = many(chats, rows, words);
      for (const limit of [1, 7, 200, 500]) expect(await store.promptHistory('p1', limit)).toEqual(oldHistory(db, 'p1', limit));
    }
  });

  it('shares one read between asks, lets the engine work, and picks up rows written meanwhile', async () => {
    const { db, store, put } = many(300, 30_000, 20);
    let turns = 0;
    let done = false;
    const tick = () => { if (done) return; turns += 1; setImmediate(tick); };
    setImmediate(tick);
    const first = store.promptHistory('p1', 200);
    const second = store.promptHistory('p1', 200);
    put.run('late', 'x1', 'user', JSON.stringify([{ type: 'text', text: 'written meanwhile' }]), 1_000_000, null);
    const [a, b] = await Promise.all([first, second]);
    done = true;
    expect(turns).toBeGreaterThan(0);
    expect(a[0]).toBe('written meanwhile');
    expect(b).toEqual(a);
    expect(a).toEqual(oldHistory(db, 'p1', 200));
  });
});
