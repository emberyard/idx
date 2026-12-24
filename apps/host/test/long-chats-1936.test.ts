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
  it('keeps the Up history current from the rows added since, per project', () => {
    const { store, say } = seed();
    say('c1', 'user', 'first'); say('c1', 'assistant', 'reply'); say('c1', 'user', 'second');
    expect(store.promptHistory('p1', 10)).toEqual(['second', 'first']);
    say('c2', 'user', 'other project'); say('c1', 'user', 'first'); say('c1', 'user', 'third');
    expect(store.promptHistory('p1', 10)).toEqual(['third', 'first', 'second']);
    expect(store.promptHistory('p1', 2)).toEqual(['third', 'first']);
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
