import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { looseMatchExpression } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { OutputsService } from '../src/outputs/outputs-service.js';
import { RecallIndex } from '../src/recall/recall-index.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { LibrarySearch } from '../src/search/library-search.js';
import { SnapshotService } from '../src/snapshots/snapshot-service.js';

// ticket 1933: old chats and files are found, and clean-up keeps what it should.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-find-'))); dirs.push(d); return d; };
const PROJECT = '11111111-1111-4111-8111-111111111111';

function seed() {
  const root = scratch();
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(PROJECT, 'Demo', join(root, 'demo'), 'repo', 1, 1);
  const session = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 1)`);
  session.run('long', PROJECT, 'Long');
  session.run('one', PROJECT, 'One');
  const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < 40; i++) msg.run(`l${i}`, 'long', 'assistant', JSON.stringify([{ type: 'text', text: 'pricing table pricing table' }]), 100 + i);
  msg.run('d1', 'one', 'user', JSON.stringify([{ type: 'text', text: 'here is the pricing table for the dentist clinic' }]), 50);
  db.prepare(`INSERT INTO memory_items (id, scope, project_id, text, why, state, cli, created_at) VALUES ('mem1', 'project', ?, 'pricing table rule', '', 'kept', 'claude', 10)`).run(PROJECT);
  const recall = new RecallIndex(join(root, 'recall.db'));
  const chat = recall.db.prepare(`INSERT INTO chats (key, cli, native_id, path, folder, title, n, started, updated, agent) VALUES (?, 'claude', ?, '/p', '/p', ?, 30, 1, 2, ?)`);
  const line = recall.db.prepare('INSERT INTO msg (chat, seq, role, ts, text) VALUES (?, ?, ?, ?, ?)');
  const past = Number(chat.run('past', 'n-past', 'Past', 0).lastInsertRowid);
  const sub = Number(chat.run('sub', 'n-sub', 'Helper', 1).lastInsertRowid);
  for (let i = 0; i < 30; i++) { line.run(past, i, 'user', i, 'pricing table again'); line.run(sub, i, 'assistant', i, 'pricing table pricing table'); }
  const index = new ChatSearchIndex(db, () => undefined);
  const outputs = new OutputsService({ db, dataDir: root, now: () => 1_000, log: () => undefined });
  const library = new LibrarySearch({
    db, recall: { enabled: () => true, searchLines: (p) => recall.searchLines(p) }, outputs, outside: null, log: () => undefined,
    sessions: { search: () => [], searchIndex: () => index },
  });
  return { root, db, recall, index, outputs, library };
}

describe('search', () => {
  it('one long chat and helper transcripts do not push out memory and files', async () => {
    const { root, db, index, outputs, library } = seed();
    index.fillAll();
    const report = join(root, 'report.md');
    writeFileSync(report, 'pricing table report');
    outputs.keep('one', PROJECT, 'One', [root], [{ path: report }]);
    for (let i = 0; i < 450; i++) db.prepare(`INSERT INTO chat_outputs (id, session_id, project_id, chat_title, source_path, name, kind, bytes, copy_path, excerpt, source_mtime, created_at) VALUES (?, 'one', ?, 'One', ?, 'n.md', 'markdown', 1, '/x', 'nothing', 1, ?)`).run(`x${i}`, PROJECT, `/n/${i}`, 5_000 + i);
    const hits = library.search({ query: 'pricing table', limit: 8 });
    expect(hits.filter((h) => h.sessionId === 'long').length).toBeLessThanOrEqual(2);
    expect(hits.some((h) => h.title === 'Helper')).toBe(false);
    expect(hits.some((h) => h.source === 'memory')).toBe(true);
    // 450 newer files with other words do not hide the old one.
    expect(hits.some((h) => h.source === 'output')).toBe(true);
    expect(outputs.list(undefined, 'report').map((f) => f.name)).toEqual(['report.md']);
  });

  it('a dictated phrase finds a close match, marked as one', async () => {
    const { index, library } = seed();
    index.fillAll();
    expect(looseMatchExpression('alpha')).toBeNull();
    const hits = library.search({ query: 'that pricing table you made for the dentist invoice', limit: 10 });
    const hit = hits.find((h) => h.messageId === 'd1');
    expect(hit?.close).toBe(true);
  });
});

describe('undo snapshots', () => {
  it('an idle project loses only what is past the age limit', async () => {
    const root = scratch();
    const work = join(root, 'work');
    mkdirSync(work, { recursive: true });
    let now = 1_000_000;
    const svc = new SnapshotService({ root: join(root, 'snapshots'), log: () => undefined, now: () => now, allows: () => true });
    writeFileSync(join(work, 'a.txt'), 'a');
    await svc.before(PROJECT, work, 'before-revert');
    await svc.settled();
    const list = join(root, 'snapshots', `${PROJECT}.git`, 'idx', 'snapshots.jsonl');
    await svc.pruneAll();
    expect(readFileSync(list, 'utf8').trim()).not.toBe('');
    now += 40 * 24 * 60 * 60 * 1000;
    await svc.pruneAll();
    expect(readFileSync(list, 'utf8').trim()).toBe('');
    expect(existsSync(join(work, 'a.txt'))).toBe(true);
  });
});
