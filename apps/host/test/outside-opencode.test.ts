import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { listOpenCode, parseOpenCode, type StoreHomes } from '../src/outside/stores.js';

// IDX-970: a miniature of opencode 2.2.5's opencode.db (tables and columns seen on the real file; rows copied in shape from the capture).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function store() {
  const root = mkdtempSync(join(tmpdir(), 'idx-oc-store-'));
  dirs.push(root);
  const data = join(root, 'share');
  mkdirSync(join(data, 'opencode'), { recursive: true });
  const db = new Database(join(data, 'opencode', 'opencode.db'));
  db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text, parent_id text, directory text NOT NULL, title text, time_created integer, time_updated integer, time_archived integer);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer, time_updated integer, data text NOT NULL);`);
  const proj = join(root, 'proj');
  mkdirSync(proj);
  const ins = db.prepare('INSERT INTO session_v2 (id, project_id, parent_id, directory, title, time_created, time_updated, time_archived) VALUES (?,?,?,?,?,?,?,?)');
  ins.run('ses_a', 'p', null, proj, 'Running the pwd command', 1000, 5000, null);
  ins.run('ses_empty', 'p', null, proj, null, 1000, 6000, null); // made at start, never used
  ins.run('ses_child', 'p', 'ses_a', proj, 'sub agent', 1000, 7000, null);
  ins.run('ses_other', 'p', null, join(root, 'elsewhere'), 'other folder', 1000, 8000, null);
  const msg = db.prepare('INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?,?,?,?,?,?,?)');
  msg.run('m1', 'ses_a', 'user', 1, 1100, 1100, JSON.stringify({ text: 'Run pwd, then say done', files: [] }));
  msg.run('m2', 'ses_a', 'assistant', 2, 1200, 1200, JSON.stringify({ content: [{ type: 'reasoning', text: 'thinking' }, { type: 'tool', id: 'call_1', name: 'shell', state: { status: 'completed', input: { command: 'pwd' } } }] }));
  msg.run('m3', 'ses_a', 'assistant', 3, 1300, 1300, JSON.stringify({ content: [{ type: 'text', text: 'done' }] }));
  msg.run('m4', 'ses_a', 'idle', 4, 1400, 1400, JSON.stringify({ outcome: 'succeeded' }));
  db.close();
  const homes: StoreHomes = { home: root, grokHome: join(root, 'g'), cursorHome: join(root, 'c'), kimiHome: join(root, 'k'), opencodeHome: data, geminiHome: root };
  return { homes, proj };
}

describe('OpenCode past chats (read-only)', () => {
  it('lists the folder\'s used, top-level sessions with title, first prompt and message count', async () => {
    const { homes, proj } = store();
    const rows = await listOpenCode(homes, proj);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cli: 'opencode', nativeId: 'ses_a', title: 'Running the pwd command', firstPrompt: 'Run pwd, then say done', storeCount: 3, readable: true });
  });
  it('reads user text, assistant text and tool calls; skips reasoning and idle markers', async () => {
    const { homes, proj } = store();
    const [row] = await listOpenCode(homes, proj);
    const { messages } = await parseOpenCode(row!.file);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'assistant']);
    expect(messages[1]!.parts).toEqual([{ type: 'tool_use', id: 'call_1', name: 'Bash', input: { command: 'pwd' } }]);
    expect(messages[2]!.parts).toEqual([{ type: 'text', text: 'done' }]);
  });
  it('no database = nothing listed; a missing file never throws', async () => {
    const { homes, proj } = store();
    expect(await listOpenCode({ ...homes, opencodeHome: join(homes.home, 'nope') }, proj)).toEqual([]);
    expect((await parseOpenCode(`${join(homes.home, 'nope.db')}#x`)).messages).toEqual([]);
  });
});
