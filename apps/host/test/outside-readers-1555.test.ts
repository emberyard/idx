import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTSIDE_CHATS } from '@idx/protocol/config';
import { LabsService } from '../src/labs/labs-service.js';
import { OutsideChatsService } from '../src/outside/outside-service.js';
import { listCodex, listKimi, listOpenCode, newPassListings, openCodeShapeOf, parseOpenCode, type StoreHomes } from '../src/outside/stores.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';
import { writeOutsideFixture } from '../../../scripts/live/outside-fixture.mjs';

// IDX-1555. Hand-written temp fixtures only. The OpenCode 1.x shape (tables session / message / part) follows the public source at tag v1.19.6:
// packages/core/src/session/sql.ts and packages/schema/src/v1/session.ts (github.com/anomalyco/opencode).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-1555-')); dirs.push(d); return d; };

function opencodeHomes(root: string, shape: 'legacy' | 'v2' | 'other'): { homes: StoreHomes; proj: string } {
  const data = join(root, 'share');
  mkdirSync(join(data, 'opencode'), { recursive: true });
  const proj = join(root, 'proj');
  mkdirSync(proj);
  const db = new Database(join(data, 'opencode', 'opencode.db'));
  if (shape === 'legacy') {
    db.exec(`CREATE TABLE session (id text PRIMARY KEY, project_id text, parent_id text, directory text NOT NULL, title text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, time_archived integer);
      CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
      CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);`);
    const s = db.prepare('INSERT INTO session VALUES (?,?,?,?,?,?,?,?)');
    s.run('ses_a', 'p', null, proj, 'Running the pwd command', 1000, 5000, null);
    s.run('ses_empty', 'p', null, proj, 'unused', 1000, 6000, null);
    s.run('ses_child', 'p', 'ses_a', proj, 'sub agent', 1000, 7000, null);
    s.run('ses_old', 'p', null, proj, 'archived one', 1000, 7500, 7600);
    s.run('ses_other', 'p', null, join(root, 'elsewhere'), 'other folder', 1000, 8000, null);
    const m = db.prepare('INSERT INTO message VALUES (?,?,?,?,?)');
    m.run('m1', 'ses_a', 1100, 1100, JSON.stringify({ role: 'user' }));
    m.run('m2', 'ses_a', 1200, 1200, JSON.stringify({ role: 'assistant' }));
    m.run('m3', 'ses_old', 1100, 1100, JSON.stringify({ role: 'user' }));
    m.run('m4', 'ses_other', 1100, 1100, JSON.stringify({ role: 'user' }));
    const p = db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)');
    p.run('p1', 'm1', 'ses_a', 1100, 1100, JSON.stringify({ type: 'text', text: 'Run pwd, then say done', synthetic: true }));
    p.run('p2', 'm1', 'ses_a', 1101, 1101, JSON.stringify({ type: 'text', text: 'Run pwd, then say done' }));
    p.run('p3', 'm2', 'ses_a', 1200, 1200, JSON.stringify({ type: 'reasoning', text: 'thinking' }));
    p.run('p4', 'm2', 'ses_a', 1201, 1201, JSON.stringify({ type: 'tool', callID: 'call_1', tool: 'bash', state: { status: 'completed', input: { command: 'pwd' } } }));
    p.run('p5', 'm2', 'ses_a', 1202, 1202, JSON.stringify({ type: 'text', text: 'done' }));
  } else if (shape === 'v2') {
    db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text, parent_id text, directory text NOT NULL, title text, time_created integer, time_updated integer, time_archived integer);
      CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer, time_updated integer, data text NOT NULL);`);
    db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?)').run('ses_v2', 'p', null, proj, 'v2 chat', 1000, 5000, null);
    db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)').run('m1', 'ses_v2', 'user', 1, 1100, 1100, JSON.stringify({ text: 'hello v2' }));
  } else {
    db.exec('CREATE TABLE something_else (a text)');
  }
  db.close();
  return { homes: { home: root, grokHome: join(root, 'g'), cursorHome: join(root, 'c'), kimiHome: join(root, 'k'), opencodeHome: data, geminiHome: root }, proj };
}

describe('IDX-1555 A: OpenCode store shapes', () => {
  it('a store with only session / message / part lists its chats, with title, first real prompt, count and folder', async () => {
    const { homes, proj } = opencodeHomes(scratch(), 'legacy');
    const rows = await listOpenCode(homes, proj);
    expect(rows).toHaveLength(1); // not the empty, child, archived or other-folder sessions
    expect(rows[0]).toMatchObject({ cli: 'opencode', nativeId: 'ses_a', title: 'Running the pwd command', firstPrompt: 'Run pwd, then say done', storeCount: 2, folder: proj, readable: true });
    expect((await listOpenCode(homes, null)).map((r) => r.nativeId).sort()).toEqual(['ses_a', 'ses_other']);
  });

  it('reads the legacy chat: user text (not the synthetic part), assistant text and tool calls, no reasoning', async () => {
    const { homes, proj } = opencodeHomes(scratch(), 'legacy');
    const [row] = await listOpenCode(homes, proj);
    const { messages } = await parseOpenCode(row!.file);
    expect(messages.map((m) => [m.role, m.parts.map((p) => p.type)])).toEqual([['user', ['text']], ['assistant', ['tool_use', 'text']]]);
    expect(messages[0]!.parts[0]).toEqual({ type: 'text', text: 'Run pwd, then say done' });
    expect(messages[1]!.parts[0]).toEqual({ type: 'tool_use', id: 'call_1', name: 'Bash', input: { command: 'pwd' } });
  });

  it('a session_v2 store still lists and reads', async () => {
    const { homes, proj } = opencodeHomes(scratch(), 'v2');
    const rows = await listOpenCode(homes, proj);
    expect(rows.map((r) => [r.nativeId, r.title, r.firstPrompt, r.storeCount])).toEqual([['ses_v2', 'v2 chat', 'hello v2', 1]]);
    expect((await parseOpenCode(rows[0]!.file)).messages.map((m) => m.role)).toEqual(['user']);
  });

  it('an unknown shape lists nothing, logs once (not per call), and the Past chats probe names it', async () => {
    const { homes, proj } = opencodeHomes(scratch(), 'other');
    const log: string[] = [];
    expect(await listOpenCode(homes, proj, (m) => log.push(m))).toEqual([]);
    expect(await listOpenCode(homes, null, (m) => log.push(m))).toEqual([]);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/unsupported OpenCode store shape/);
    expect(openCodeShapeOf(join(homes.opencodeHome, 'opencode', 'opencode.db')).kind).toBe('unsupported');
  });

  it('a session table missing an optional column (no time_archived, no parent_id) still lists', async () => {
    const root = scratch();
    const { homes, proj } = opencodeHomes(root, 'other');
    const db = new Database(join(homes.opencodeHome, 'opencode', 'opencode.db'));
    db.exec(`CREATE TABLE session (id text PRIMARY KEY, directory text NOT NULL, title text);
      CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, data text NOT NULL);`);
    db.prepare('INSERT INTO session VALUES (?,?,?)').run('s1', proj, 'bare');
    db.prepare('INSERT INTO message VALUES (?,?,?)').run('m1', 's1', JSON.stringify({ role: 'user' }));
    db.close();
    const rows = await listOpenCode(homes, proj);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ nativeId: 's1', title: 'bare', storeCount: 1 });
    expect(rows[0]!.firstPrompt).toBeUndefined();
  });
});

describe('IDX-1555 B: no second copy of outside text in idx.db while Past chats is on', () => {
  let env: SessionEnv;
  let home: string;
  let homes: StoreHomes;
  let labs: LabsService;
  let svc: OutsideChatsService;
  let recall = false;
  const rowsIn = (): number => (env.deps.db.prepare("SELECT COUNT(*) AS n FROM chat_fts WHERE session_id LIKE 'outside|%'").get() as { n: number }).n;
  const mapRows = (): number => (env.deps.db.prepare("SELECT COUNT(*) AS n FROM chat_fts_map WHERE message_id LIKE 'outside|%'").get() as { n: number }).n;
  const logs: string[] = [];

  beforeEach(() => {
    env = makeSessionEnv();
    home = join(env.root, 'home');
    writeOutsideFixture(home, env.root);
    process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
    homes = { home, grokHome: join(home, '.grok'), cursorHome: join(home, '.cursor'), kimiHome: join(home, '.kimi-code'), opencodeHome: join(home, '.opencode'), geminiHome: home };
    labs = new LabsService({ db: env.deps.db, log: () => undefined });
    labs.set({ id: OUTSIDE_CHATS.labId, state: 'limited', projects: [env.projectId] });
    recall = false;
    logs.length = 0;
    svc = new OutsideChatsService({ db: env.deps.db, log: (m) => logs.push(m), now: env.deps.now, projects: env.projects, sessions: env.sessions, search: env.sessions.searchIndex(), labs, homes: () => homes, recallOn: () => recall });
    env.sessions.searchIndex().fillAll();
  });
  afterEach(() => { svc.stop(); delete process.env.CLAUDE_CONFIG_DIR; env.cleanup(); });

  it('recall on: listing writes no outside row; rows written earlier are removed in chunks on the next pass, logged once', async () => {
    await svc.list(env.projectId);
    const before = rowsIn();
    expect(before).toBeGreaterThan(0);
    expect(mapRows()).toBe(before);
    recall = true;
    await svc.list(env.projectId, { refresh: true });
    expect(rowsIn()).toBe(before); // nothing new, nothing removed by a plain list
    await svc.purgeOutsideRows();
    expect(rowsIn()).toBe(0);
    expect(mapRows()).toBe(0);
    await svc.purgeOutsideRows();
    expect(logs.filter((m) => /removed \d+ copied search rows/.test(m))).toHaveLength(1);
    // a fresh list (recall still on) writes none
    await svc.list(env.projectId, { refresh: true });
    expect(rowsIn()).toBe(0);
  });

  it('the purge runs in capped chunks', async () => {
    await svc.list(env.projectId);
    const before = rowsIn();
    const search = env.sessions.searchIndex();
    expect(search.dropOutsideChunk(OUTSIDE_CHATS.indexPrefix, 2)).toBe(2);
    expect(rowsIn()).toBe(before - 2);
    expect(mapRows()).toBe(before - 2);
  });

  it('recall off: rows are written and kept, a pass never removes them', async () => {
    await svc.pass();
    const n = rowsIn();
    expect(n).toBeGreaterThan(0);
    await svc.purgeOutsideRows();
    await svc.pass();
    expect(rowsIn()).toBe(n);
    expect(svc.withHits('HERON', [], 10)).toHaveLength(1);
  });

  it('background pass with recall on removes old rows and writes none', async () => {
    await svc.list(env.projectId);
    expect(rowsIn()).toBeGreaterThan(0);
    recall = true;
    await svc.pass();
    expect(rowsIn()).toBe(0);
  });
});

describe('IDX-1555 C: one Codex walk and one Kimi index read per pass', () => {
  const N = 5;

  function fixture() {
    const root = scratch();
    const codexHome = join(root, 'codex');
    const kimiHome = join(root, 'kimi');
    const day = join(codexHome, 'sessions', '2026', '11', '10');
    mkdirSync(day, { recursive: true });
    mkdirSync(kimiHome, { recursive: true });
    const folders: string[] = [];
    const idx: string[] = [];
    for (let i = 0; i < N; i++) {
      const folder = join(root, `p${i}`);
      mkdirSync(folder);
      folders.push(folder);
      const id = `0198d6a1-0000-7000-8000-00000000000${i}`;
      writeFileSync(join(day, `rollout-2026-11-10T09-0${i}-00-${id}.jsonl`), [
        JSON.stringify({ type: 'session_meta', payload: { id, cwd: folder, timestamp: '2026-11-10T09:00:00.000Z', source: 'cli' } }),
        JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: `codex ask ${i}` } }),
      ].join('\n'));
      const sdir = join(kimiHome, 'sessions', `s${i}`);
      mkdirSync(join(sdir, 'agents', 'main'), { recursive: true });
      writeFileSync(join(sdir, 'agents', 'main', 'wire.jsonl'), '{}\n');
      writeFileSync(join(sdir, 'state.json'), JSON.stringify({ title: `kimi ${i}`, updatedAt: '2026-11-10T09:00:00.000Z' }));
      idx.push(JSON.stringify({ sessionId: `k${i}`, sessionDir: sdir, workDir: folder }));
    }
    writeFileSync(join(kimiHome, 'session_index.jsonl'), idx.join('\n'));
    const homes: StoreHomes = { home: root, codexHome, kimiHome, grokHome: join(root, 'g'), cursorHome: join(root, 'c'), opencodeHome: join(root, 'o'), geminiHome: root };
    return { homes, folders };
  }

  it('a listing per project reads the stores N times; one shared listing reads each once, with the same rows', async () => {
    const { homes, folders } = fixture();
    const perProject = newPassListings().calls; // the old behaviour: every call starts from nothing
    for (const f of folders) { const own = newPassListings(); await listCodex(homes, f, own); await listKimi(homes, f, own); perProject.codex += own.calls.codex; perProject.kimi += own.calls.kimi; }
    const shared = newPassListings();
    const codex: string[][] = [];
    const kimi: string[][] = [];
    for (const f of folders) { codex.push((await listCodex(homes, f, shared)).map((r) => r.nativeId)); kimi.push((await listKimi(homes, f, shared)).map((r) => r.nativeId)); }
    expect(perProject).toEqual({ codex: N, kimi: N });
    expect(shared.calls).toEqual({ codex: 1, kimi: 1 });
    expect(codex.map((c) => c.length)).toEqual(Array(N).fill(1));
    expect(kimi).toEqual(folders.map((_, i) => [`k${i}`]));
  });

  it('the background pass lists Codex and Kimi once for all projects', async () => {
    const { homes, folders } = fixture();
    const calls: Array<{ codex: number; kimi: number }> = [];
    const projects = folders.map((path, i) => ({ id: `proj-${i}`, name: `p${i}`, path, archived: false }));
    const svc = new OutsideChatsService({
      db: {} as never, log: () => undefined, now: () => Date.now(),
      projects: { list: () => projects as never, get: (id: string) => projects.find((p) => p.id === id) as never },
      sessions: { terminalChats: async () => [], heldBy: () => undefined } as never,
      search: { enabled: () => false, epoch: 0 } as never,
      labs: { subscribe: () => () => undefined, allows: () => true } as never,
      homes: () => homes, onPassListings: (c) => calls.push({ ...c }),
    });
    // the hidden-ids read needs a settings table
    (svc as unknown as { hidden: () => Set<string> }).hidden = () => new Set();
    await svc.pass();
    svc.stop();
    expect(calls).toEqual([{ codex: 1, kimi: 1 }]);
  }, 30_000);
});
