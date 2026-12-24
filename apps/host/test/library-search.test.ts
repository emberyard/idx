import { mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSearchQuery } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { OutputsService } from '../src/outputs/outputs-service.js';
import { RecallIndex } from '../src/recall/recall-index.js';
import { LibrarySearch } from '../src/search/library-search.js';
import { SessionStore } from '../src/sessions/session-store.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-library-'))); dirs.push(d); return d; };

const PROJECT = '11111111-1111-4111-8111-111111111111';

function seed() {
  const root = scratch();
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(PROJECT, 'Demo', join(root, 'demo'), 'repo', 1, 1);
  db.prepare(`INSERT INTO profiles (id, label, provider) VALUES ('work', 'Work', 'claude')`).run();
  const session = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  session.run('s-quiet', PROJECT, 'personal', 'claude', 'Quiet', 'idle', 1, 1, 1);
  session.run('s-need', PROJECT, 'personal', 'grok', 'Waiting', 'needs_you', 1, 1, 1);
  session.run('s-files', PROJECT, 'work', 'claude', 'Files', 'idle', 1, 1, 1);
  const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  msg.run('m-old', 's-quiet', 'user', JSON.stringify([{ type: 'text', text: 'alphaquartz from last year' }]), 1_000);
  msg.run('m-need', 's-need', 'user', JSON.stringify([{ type: 'text', text: 'alphaquartz needs a look' }]), 2_000_000_000_000);
  msg.run('m-file', 's-files', 'assistant', JSON.stringify([{ type: 'text', text: 'alphaquartz wrote a report' }, { type: 'files_changed', files: [{ path: '/tmp/a.md', add: 1, del: 0 }] }]), 2_000_000_000_000);
  db.prepare(`INSERT INTO memory_items (id, scope, project_id, text, why, state, cli, created_at) VALUES ('mem1', 'project', ?, 'remember alphaquartz', 'a kept note', 'kept', 'claude', 2_000_000_000_000)`).run(PROJECT);
  const store = new SessionStore(db);
  const outputs = new OutputsService({ db, dataDir: root, now: () => 2_000_000_000_000, log: () => undefined });
  const library = new LibrarySearch({
    db,
    sessions: {
      search: (q, limit) => store.searchMessages(parseSearchQuery(q).text, { limit: limit ?? 20, radius: 40 }),
      searchIndex: () => ({ ready: () => false, search: () => [] }) as never,
    },
    recall: null,
    outputs,
    outside: null,
    log: () => undefined,
  });
  return { root, db, outputs, library };
}

describe('library search', () => {
  it('ticket 1941: All chats gets one hit per chat, chats only, inside the named projects', () => {
    const { library } = seed();
    const hits = library.search({ query: 'alphaquartz', perChat: true });
    expect(hits.map((h) => h.sessionId).sort()).toEqual(['s-files', 's-need', 's-quiet']);
    expect(library.search({ query: 'alphaquartz', perChat: true, projectIds: [] })).toEqual([]);
    expect(library.search({ query: 'alphaquartz', perChat: true, projectIds: [PROJECT] })).toHaveLength(3);
  });

  it('finds a chat line, a kept memory note and an output, and honours the filters', () => {
    const { root, outputs, library } = seed();
    const report = join(root, 'report.md');
    writeFileSync(report, '# Report\n\nalphaquartz in the body\n');
    writeFileSync(join(root, 'code.ts'), 'export const x = 1\n');
    outputs.keep('s-files', PROJECT, 'Files', [root], [{ path: report }, { path: join(root, 'code.ts') }, { path: '/etc/passwd' }]);
    expect(outputs.list(PROJECT).map((f) => f.name)).toEqual(['report.md']);

    const all = library.search({ query: 'alphaquartz', limit: 20 });
    expect(all.some((h) => h.messageId === 'm-need')).toBe(true);
    expect(all.some((h) => h.source === 'memory' && h.memoryId === 'mem1')).toBe(true);
    expect(all.some((h) => h.source === 'output' && h.title === 'report.md')).toBe(true);

    expect(library.search({ query: 'alphaquartz', needsYou: true }).every((h) => h.sessionId === 's-need')).toBe(true);
    expect(library.search({ query: 'alphaquartz', agent: 'grok' }).map((h) => h.sessionId)).toContain('s-need');
    expect(library.search({ query: 'alphaquartz', agent: 'grok' }).some((h) => h.sessionId === 's-quiet')).toBe(false);
    expect(library.search({ query: 'alphaquartz', accountId: 'work' }).every((h) => h.source === 'output' || h.sessionId === 's-files')).toBe(true);
    expect(library.search({ query: 'alphaquartz', hasFiles: true }).some((h) => h.sessionId === 's-quiet')).toBe(false);
    expect(library.search({ query: 'alphaquartz', since: 1_500_000_000_000 }).some((h) => h.messageId === 'm-old')).toBe(false);

    unlinkSync(report);
    const preview = outputs.preview(outputs.list()[0]!.id);
    expect(preview.sourceGone).toBe(true);
    expect(preview.text).toContain('alphaquartz');
    expect(preview.missing).toBeUndefined();
  });
});

describe('past-chat lines', () => {
  it('searches a few thousand messages quickly and returns the neighbouring lines', () => {
    const root = scratch();
    const idx = new RecallIndex(join(root, 'recall.db'));
    const chatId = Number(idx.db.prepare(`INSERT INTO chats (key, cli, native_id, path, folder, title, n, started, updated) VALUES ('k', 'claude', 'n1', '/p', '/p', 'Speed', 2500, 1, 2)`).run().lastInsertRowid);
    const ins = idx.db.prepare('INSERT INTO msg (chat, seq, role, ts, text) VALUES (?, ?, ?, ?, ?)');
    idx.db.transaction(() => {
      for (let i = 0; i < 2500; i++) ins.run(chatId, i, i % 2 === 0 ? 'user' : 'assistant', i, i === 1200 ? 'the rare word lumenledger sits here' : `filler line ${i} about ordinary work`);
    })();
    const started = performance.now();
    const hits = idx.searchLines({ query: 'lumenledger', limit: 5 });
    expect(idx.searchLines({ query: 'lumenledger', limit: 5, perChat: true })).toHaveLength(new Set(hits.map((h) => h.chatId)).size);
    expect(performance.now() - started).toBeLessThan(250);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.snippet).toContain('lumenledger');
    expect(hits[0]!.before).toContain('filler line 1199');
    expect(hits[0]!.after).toContain('filler line 1201');
    expect(idx.searchLines({ query: 'lumenledger', limit: 5, since: 5_000 })).toEqual([]);
    expect(idx.searchLines({ query: 'tooloutputword', limit: 5 })).toEqual([]);
    idx.close();
  });
});
