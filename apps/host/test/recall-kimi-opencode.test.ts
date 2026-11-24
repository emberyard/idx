import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RECALL } from '@idx/protocol/config-recall';
import { OUTSIDE_CHATS } from '@idx/protocol/config';
import { RecallIndex } from '../src/recall/recall-index.js';
import { recallHomes } from '../src/recall/sources.js';

// IDX-1405: Kimi and OpenCode chats in Past chats, every folder. Shapes as in kimi-recall.test.ts / outside-opencode.test.ts (made-up words only).
const Database = createRequire(import.meta.url)('better-sqlite3') as typeof import('better-sqlite3');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function stores() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-ko-')));
  dirs.push(root);
  const home = join(root, 'home');
  const kimiHome = join(home, '.kimi-code');
  const line = (o: unknown) => JSON.stringify(o);
  const kimi = (id: string, workDir: string, ask: string, answer: string, at: string) => {
    const dir = join(kimiHome, 'sessions', `wd_${id}`, id);
    mkdirSync(join(dir, 'agents', 'main'), { recursive: true });
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ createdAt: at, updatedAt: at, title: '', lastPrompt: ask }));
    writeFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), [
      line({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: ask }] }, time: 1 }),
      line({ type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: answer } }, time: 2 }),
    ].join('\n') + '\n');
    return line({ sessionId: id, sessionDir: dir, workDir });
  };
  mkdirSync(kimiHome, { recursive: true });
  writeFileSync(join(kimiHome, 'session_index.jsonl'), [
    kimi('k-one', '/work/alpha', 'Kimi question about PLOVER-21', 'Kimi answer', '2026-11-20T10:00:00.000Z'),
    kimi('k-two', '/work/beta', 'Kimi second question', 'Second answer', '2026-11-21T10:00:00.000Z'),
  ].join('\n') + '\n');
  const ocDir = join(home, '.local', 'share', 'opencode');
  mkdirSync(ocDir, { recursive: true });
  const db = new Database(join(ocDir, 'opencode.db'));
  db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text, parent_id text, directory text NOT NULL, title text, time_created integer, time_updated integer, time_archived integer);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer, time_updated integer, data text NOT NULL);`);
  db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?)').run('oc-1', 'p', null, '/work/alpha', 'OpenCode title', 1_763_000_000_000, 1_763_700_000_000, null);
  db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?)').run('oc-empty', 'p', null, '/work/gamma', 'never used', 1_763_000_000_000, 1_763_000_000_000, null);
  db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)').run('m1', 'oc-1', 'user', 1, 1, 1, JSON.stringify({ text: 'OpenCode question about WREN-44' }));
  db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)').run('m2', 'oc-1', 'assistant', 2, 2, 2, JSON.stringify({ content: [{ type: 'text', text: 'OpenCode answer' }] }));
  db.close();
  return { root, home, db: join(ocDir, 'opencode.db') };
}

describe('IDX-1405 Kimi and OpenCode in Past chats', () => {
  it('lists them in their folders with their text (searchable, readable), read-only, and drops a chat that is gone', async () => {
    const { root, home, db } = stores();
    const before = readFileSync(db);
    const mtime = statSync(db).mtimeMs;
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(recallHomes(home, {}));
    const all = idx.recent({ limit: RECALL.recent.maxLimit });
    expect(all.map((h) => `${h.cli}:${h.nativeId}:${h.folder}`).sort()).toEqual(['kimi:k-one:/work/alpha', 'kimi:k-two:/work/beta', 'opencode:oc-1:/work/alpha']);
    expect(all.find((h) => h.nativeId === 'oc-1')?.title).toBe('OpenCode title');
    expect(all.find((h) => h.nativeId === 'k-one')?.title).toBe('Kimi question about PLOVER-21');
    expect(idx.search({ query: 'PLOVER' }).map((h) => h.nativeId)).toEqual(['k-one']);
    expect(idx.search({ query: 'WREN' }).map((h) => h.nativeId)).toEqual(['oc-1']);
    expect(idx.read({ id: all.find((h) => h.nativeId === 'oc-1')!.id })?.messages.map((m) => m.text)).toEqual(['OpenCode question about WREN-44', 'OpenCode answer']);
    const alpha = idx.folders({}).find((f) => f.folder === '/work/alpha')!;
    expect(alpha.clis).toEqual(['kimi', 'opencode']);
    expect(idx.recent({ cli: 'kimi', limit: 10 }).length).toBe(2);
    // Read-only: the OpenCode database is byte-for-byte the same.
    expect(readFileSync(db).equals(before)).toBe(true);
    expect(statSync(db).mtimeMs).toBe(mtime);
    // A Kimi chat that leaves its index leaves Past chats on the next pass.
    const index = join(home, '.kimi-code', 'session_index.jsonl');
    writeFileSync(index, readFileSync(index, 'utf8').split('\n').filter((l) => !l.includes('k-two')).join('\n'));
    await idx.pass(recallHomes(home, {}));
    expect(idx.recent({ limit: 10 }).map((h) => h.nativeId).sort()).toEqual(['k-one', 'oc-1']);
    idx.close();
  });

  it('a store that cannot be read keeps its chats and is named; one past the size cap is listed by its title, never loaded', async () => {
    const { root, home, db } = stores();
    const idx = new RecallIndex(join(root, 'recall.db'));
    await idx.pass(recallHomes(home, {}));
    expect(idx.recent({ limit: 10 }).length).toBe(3);
    // OpenCode's file is replaced by something that is not a database (mid-write, a new format): nothing is dropped.
    writeFileSync(db, 'not a database');
    const r = await idx.pass(recallHomes(home, {}));
    expect(r.unreadable.map((u) => u.cli)).toContain('opencode');
    expect(idx.recent({ cli: 'opencode', limit: 10 }).map((h) => h.nativeId)).toEqual(['oc-1']);
    idx.close();
    // A Kimi wire log over the cap: title only.
    const big = stores();
    const wire = join(big.home, '.kimi-code', 'sessions', 'wd_k-one', 'k-one', 'agents', 'main', 'wire.jsonl');
    writeFileSync(wire, `${readFileSync(wire, 'utf8')}${' '.repeat(OUTSIDE_CHATS.maxParseBytes + 1)}\n`);
    const idx2 = new RecallIndex(join(big.root, 'recall.db'));
    await idx2.pass(recallHomes(big.home, {}));
    const one = idx2.recent({ limit: 10 }).find((h) => h.nativeId === 'k-one')!;
    expect(idx2.read({ id: one.id })?.messages.map((m) => m.text)).toEqual(['Kimi question about PLOVER-21']);
    expect(idx2.search({ query: 'answer' }).some((h) => h.nativeId === 'k-one')).toBe(false);
    idx2.close();
  });
});
