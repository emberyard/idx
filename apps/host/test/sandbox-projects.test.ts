import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realSessionFns } from '@idx/adapter-claude';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { claudeProjectKey, moveClaudeStore, moveGeminiStore } from '../src/projects/keep-stores.js';
import { makeTestEnv, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-707: these tests create sandboxes, and every sandbox runs a real `git init` (product behaviour, asserted below). It takes
// ~60 ms idle but several seconds when the Mac is saturated (a parallel build, other test files), over the 5 s default. A hang here
// is forever, so a 30 s bound still catches one and ends the false failures.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

// The Agent SDK's own readers (the ones IDX lists, syncs and resumes with).
const { getSessionInfo, getSessionMessages } = realSessionFns;

/** A minimal Claude Code transcript (the line shape the CLI writes) the Agent SDK reads back. */
function writeTranscript(projectsRoot: string, cwd: string, id: string, text = 'hello there'): string {
  const dir = join(projectsRoot, claudeProjectKey(cwd));
  mkdirSync(dir, { recursive: true });
  const ts = new Date(0).toISOString();
  const base = { sessionId: id, cwd, timestamp: ts, isSidechain: false, userType: 'external', version: '2.1.295' };
  const lines = [
    { ...base, type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: text } },
    { ...base, type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'hi back' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } },
  ];
  const file = join(dir, `${id}.jsonl`);
  writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return file;
}

const ID = '11111111-2222-4333-8444-555555555555';

describe('IDX-108 claudeProjectKey (the CLI / SDK bt())', () => {
  it('replaces every non-alphanumeric character with "-"', () => {
    expect(claudeProjectKey('/Users/r/Library/Application Support/IDX/sandboxes/2026-10-13-hi-n2mgkj'))
      .toBe('-Users-r-Library-Application-Support-IDX-sandboxes-2026-10-13-hi-n2mgkj');
  });
  it('cuts keys past 200 characters and appends a base-36 hash of the path', () => {
    const long = `/x/${'a'.repeat(250)}`;
    const key = claudeProjectKey(long);
    expect(key.slice(0, 200)).toBe(long.replace(/[^a-zA-Z0-9]/g, '-').slice(0, 200));
    expect(key).toMatch(/^.{200}-[0-9a-z]+$/);
    expect(claudeProjectKey(`${long}b`)).not.toBe(key);
  });
});

describe('IDX-108 moveClaudeStore', () => {
  let env: TestEnv;
  beforeEach(() => { env = makeTestEnv(); });
  afterEach(() => env.cleanup());

  it('moves transcripts, sidecars and memory to the new key, stamps them, sets aside collisions and leaves others alone', async () => {
    const root = join(env.root, 'projects');
    const oldReal = join(env.root, 'sandboxes', 'chat-abc234');
    const newReal = join(env.root, 'code', 'keeper');
    writeTranscript(root, oldReal, ID);
    mkdirSync(join(root, claudeProjectKey(oldReal), ID, 'tool-results'), { recursive: true });
    mkdirSync(join(root, claudeProjectKey(oldReal), 'memory'), { recursive: true });
    writeFileSync(join(root, claudeProjectKey(oldReal), 'memory', 'MEMORY.md'), 'notes');
    // A chat started in a subfolder (terminal), and a lookalike key from an unrelated folder ("chat-abc234-other").
    writeTranscript(root, join(oldReal, 'sub'), 'sub-1');
    writeTranscript(root, `${oldReal}-other`, 'other-1');
    // Something already at the destination is set aside, never overwritten.
    writeTranscript(root, newReal, ID, 'older copy');

    const r = await moveClaudeStore(root, oldReal, newReal, 42);

    expect(r.moved.sort()).toEqual([ID, 'sub-1'].sort());
    const to = join(root, claudeProjectKey(newReal));
    const lines = readFileSync(join(to, `${ID}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.at(-1)).toEqual({ type: 'relocated', sessionId: ID, relocatedCwd: newReal });
    expect(lines[0]).toMatchObject({ cwd: oldReal }); // old cwd lines are never rewritten
    expect(existsSync(join(to, `${ID}.jsonl.superseded-42`))).toBe(true);
    expect(existsSync(join(to, ID, 'tool-results'))).toBe(true);
    expect(readFileSync(join(to, 'memory', 'MEMORY.md'), 'utf8')).toBe('notes');
    expect(existsSync(join(root, claudeProjectKey(join(newReal, 'sub')), 'sub-1.jsonl'))).toBe(true);
    expect(existsSync(join(root, claudeProjectKey(oldReal)))).toBe(false);
    expect(existsSync(join(root, claudeProjectKey(`${oldReal}-other`), 'other-1.jsonl'))).toBe(true);
    // Idempotent.
    expect((await moveClaudeStore(root, oldReal, newReal, 43)).moved).toEqual([]);
  });
});

describe('IDX-108 moveGeminiStore', () => {
  let env: TestEnv;
  beforeEach(() => { env = makeTestEnv(); });
  afterEach(() => env.cleanup());

  it('re-keys the registry (same slug) and rewrites both .project_root markers; other projects untouched', async () => {
    const g = join(env.root, '.gemini');
    for (const area of ['tmp', 'history']) {
      mkdirSync(join(g, area, 'chat-abc234'), { recursive: true });
      writeFileSync(join(g, area, 'chat-abc234', '.project_root'), '/old/chat-abc234');
    }
    mkdirSync(join(g, 'tmp', 'chat-abc234', 'chats'), { recursive: true });
    writeFileSync(join(g, 'tmp', 'chat-abc234', 'chats', 'session-x.jsonl'), '{}\n');
    writeFileSync(join(g, 'projects.json'), JSON.stringify({ projects: { '/old/chat-abc234': 'chat-abc234', '/elsewhere': 'elsewhere' } }));

    expect(await moveGeminiStore(g, '/old/chat-abc234', '/new/keeper')).toBe('chat-abc234');

    expect(JSON.parse(readFileSync(join(g, 'projects.json'), 'utf8'))).toEqual({ projects: { '/elsewhere': 'elsewhere', '/new/keeper': 'chat-abc234' } });
    for (const area of ['tmp', 'history']) expect(readFileSync(join(g, area, 'chat-abc234', '.project_root'), 'utf8')).toBe('/new/keeper');
    expect(existsSync(join(g, 'tmp', 'chat-abc234', 'chats', 'session-x.jsonl'))).toBe(true);
    expect(await moveGeminiStore(g, '/old/chat-abc234', '/new/keeper')).toBeUndefined();
    expect(await moveGeminiStore(join(env.root, 'none'), '/a', '/b')).toBeUndefined();
  });
});

describe('IDX-108/109 sandbox projects', () => {
  let env: TestEnv;
  beforeEach(() => { env = makeTestEnv(); });
  afterEach(() => env.cleanup());

  it('New sandbox: an empty sandbox project (not a quick chat), git-initialised, folder <date>-sandbox-<id>', async () => {
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ asProject: true });
    expect(p).toMatchObject({ kind: 'sandbox', quick: false });
    expect(p.path.split('/').pop()).toMatch(/^\d{4}-\d{2}-\d{2}-sandbox-[a-z0-9]{6}$/);
    expect(existsSync(join(p.path, '.git'))).toBe(true);
    const bare = await projects.createSandbox({ asProject: true, gitInit: false });
    expect(existsSync(join(bare.path, '.git'))).toBe(false);
    // A quick chat's sandbox is quick; a folder added by hand is never a quick chat, even inside the sandboxes folder.
    expect((await projects.createSandbox()).quick).toBe(true);
    const inside = join(env.deps.paths.sandboxes, 'added-by-hand');
    mkdirSync(inside);
    expect(projects.create({ path: inside })).toMatchObject({ kind: 'sandbox', quick: false });
  });

  it('idle cleanup archives quick chats and sandbox projects alike (never deletes), but never a pinned one', async () => {
    const projects = new ProjectService(env.deps);
    const quick = await projects.createSandbox();
    const sandbox = await projects.createSandbox({ asProject: true });
    const pinned = await projects.createSandbox({ asProject: true });
    projects.setPinned(pinned.id, true);
    env.tick(30 * 86_400_000);
    expect(projects.archiveIdleSandboxes(14).map((p) => p.id).sort()).toEqual([quick.id, sandbox.id].sort());
    expect(existsSync(quick.path) && existsSync(sandbox.path)).toBe(true);
    expect(projects.get(pinned.id).archived).toBe(false);
  });

  it('ticket 174: archive records when and why; the idle sweep says "idle"; restore clears both; the notice is handed out once', async () => {
    const projects = new ProjectService(env.deps);
    const mine = await projects.createSandbox({ asProject: true });
    const idle = await projects.createSandbox({ asProject: true });
    expect(projects.archive(mine.id)).toMatchObject({ archived: true, archivedReason: 'you', archivedAt: expect.any(Number) });
    env.tick(30 * 86_400_000);
    projects.noteIdleSweep(projects.archiveIdleSandboxes(14).length);
    expect(projects.get(idle.id)).toMatchObject({ archived: true, archivedReason: 'idle' });
    expect(projects.get(mine.id)).toMatchObject({ archivedReason: 'you' });
    expect(projects.takeIdleSweepCount()).toBe(1);
    expect(projects.takeIdleSweepCount()).toBe(0);
    const back = projects.unarchive(idle.id);
    expect(back.archived).toBe(false);
    expect(back.archivedAt).toBeUndefined();
    expect(back.archivedReason).toBeUndefined();
  });

  it('delete (Settings ▸ Archive): only archived; a sandbox loses its folder, a repo keeps it; IDX-655: every chat row is kept', async () => {
    const projects = new ProjectService(env.deps);
    const sandbox = await projects.createSandbox({ asProject: true });
    const repoDir = join(env.root, 'mine');
    mkdirSync(repoDir);
    const repo = projects.create({ path: repoDir });
    const db = env.deps.db;
    for (const [i, p] of [sandbox, repo].entries()) {
      db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(`s${i}`, p.id);
      db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', '[]', 1)").run(`m${i}`, `s${i}`);
    }
    await expect(projects.remove(sandbox.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    projects.archive(sandbox.id);
    projects.archive(repo.id);
    await projects.remove(sandbox.id);
    await projects.remove(repo.id);
    expect(existsSync(sandbox.path)).toBe(false);
    expect(existsSync(repoDir)).toBe(true);
    // IDX-655: chats are never deleted: both rows and their messages stay, archived, with the project's name recorded.
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 2 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 2 });
    expect(db.prepare('SELECT id, archived, origin_project_name AS o FROM sessions ORDER BY id').all()).toEqual([
      { id: 's0', archived: 1, o: sandbox.name }, { id: 's1', archived: 1, o: repo.name }]);
    expect(projects.list({ includeArchived: true })).toEqual([]);
    expect(env.eventsOf('project.removed')).toEqual([{ id: sandbox.id }, { id: repo.id }]);
  });
});

describe('IDX-655 deleting a project never deletes its chats', () => {
  let senv: SessionEnv;
  afterEach(async () => { await senv.sessions.stopAll(); senv.cleanup(); });

  it('a project with 3 chats: delete keeps all 3 archived (from <name>); Restore brings a chat and its project back', async () => {
    senv = makeSessionEnv();
    const { projects, sessions } = senv;
    const db = senv.deps.db;
    const dir = join(senv.root, 'alpha');
    mkdirSync(dir);
    const alpha = projects.create({ path: dir });
    const ins = (id: string, archived: number, at: number | null) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived, archived_at, archived_reason)
      VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 1, ?, ?, ?)`).run(id, alpha.id, `chat ${id}`, archived, at, at ? 'idle' : null);
    ins('c1', 0, null); ins('c2', 0, null); ins('c3', 1, 1234);
    projects.archive(alpha.id);
    await projects.remove(alpha.id);
    expect(projects.list({ includeArchived: true }).map((p) => p.id)).not.toContain(alpha.id);
    const kept = sessions.list({ includeArchived: true }).filter((x) => x.projectId === alpha.id);
    expect(kept.map((x) => [x.id, x.archived, x.fromProject]).sort()).toEqual([['c1', true, 'alpha'], ['c2', true, 'alpha'], ['c3', true, 'alpha']]);
    // an already archived chat keeps its own date and reason
    expect(kept.find((x) => x.id === 'c3')).toMatchObject({ archivedAt: 1234, archivedReason: 'idle' });
    expect(existsSync(dir)).toBe(true);
    // Restore one chat: the project comes back (live, listed), the chat is live, the others stay archived
    const back = sessions.unarchive('c1');
    expect(back.archived).toBe(false);
    expect(back.fromProject).toBeUndefined();
    expect(projects.list().map((p) => p.id)).toContain(alpha.id);
    expect(sessions.list({ includeArchived: true }).filter((x) => x.projectId === alpha.id && x.archived).map((x) => x.id).sort()).toEqual(['c2', 'c3']);
    // deleting again (after archiving) keeps everything again; adding the folder again brings the project back too
    projects.archive(alpha.id);
    await projects.remove(alpha.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE project_id = ?').get(alpha.id)).toEqual({ n: 3 });
    expect(projects.create({ path: dir }).id).toBe(alpha.id);
    expect(projects.list().map((p) => p.id)).toContain(alpha.id);
  });

  it('a deleted sandbox gets its folder back (empty) when a chat is restored, so the chat can resume there', async () => {
    senv = makeSessionEnv();
    const { projects, sessions } = senv;
    const box = await projects.createSandbox({ asProject: true });
    senv.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('b1', ?, 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(box.id);
    projects.archive(box.id);
    await projects.remove(box.id);
    expect(existsSync(box.path)).toBe(false);
    sessions.unarchive('b1');
    expect(existsSync(box.path)).toBe(true);
  });
});

describe('IDX-108 Keep as project: every chat resumes after the move', () => {
  let senv: SessionEnv;
  const saved = { cfg: process.env.CLAUDE_CONFIG_DIR, gem: process.env.GEMINI_CLI_HOME };
  afterEach(async () => {
    await senv.sessions.stopAll();
    senv.cleanup();
    if (saved.cfg === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved.cfg;
    if (saved.gem === undefined) delete process.env.GEMINI_CLI_HOME; else process.env.GEMINI_CLI_HOME = saved.gem;
  });

  it('moves the folder and the Claude transcript; the SDK finds it under the new folder and the chat resumes there', async () => {
    senv = makeSessionEnv();
    // A scratch Claude config folder and Gemini home: never the user's own.
    process.env.CLAUDE_CONFIG_DIR = join(senv.root, 'claude-config');
    process.env.GEMINI_CLI_HOME = join(senv.root, 'gemini-home');
    mkdirSync(join(senv.root, 'claude-config', 'projects'), { recursive: true });
    const { project, session } = await senv.sessions.quickStart({});
    await senv.sessions.send(session.id, { text: 'hello there' });
    senv.deps.db.prepare('UPDATE sessions SET provider_session_id = ? WHERE id = ?').run(ID, session.id);
    writeTranscript(join(senv.root, 'claude-config', 'projects'), realpathSync(project.path), ID);
    const second = await senv.sessions.create({ projectId: project.id, kind: 'claude' });
    expect(senv.projects.get(project.id)).toMatchObject({ kind: 'sandbox', quick: false });
    const dest = join(senv.root, 'code');
    mkdirSync(dest);

    // What the router does for project.promote.
    await senv.sessions.stopProject(project.id);
    const kept = await senv.projects.promote({ id: project.id, destDir: dest }, (from, to) => senv.sessions.moveSessionStores(project.id, from, to));

    expect(kept).toMatchObject({ id: project.id, kind: 'repo', quick: false });
    expect(kept.path.startsWith(`${dest}/`)).toBe(true);
    expect(existsSync(project.path)).toBe(false);
    expect(senv.sessions.list({ projectId: project.id }).map((s) => s.id).sort()).toEqual([session.id, second.id].sort());
    // The Agent SDK (what IDX reads with, and what resumes) finds the chat under the NEW folder, with its history.
    const info = await getSessionInfo(ID, { dir: kept.path });
    expect(info).toMatchObject({ sessionId: ID, cwd: realpathSync(kept.path) });
    expect((await getSessionMessages(ID, { dir: kept.path })).length).toBe(2);
    expect(await getSessionInfo(ID, { dir: project.path })).toBeUndefined();
    // Resuming runs the CLI in the new folder with the same conversation id.
    await senv.sessions.resume(session.id);
    const resume = senv.lastDriver().calls.find((c) => c.method === 'resume');
    expect((resume?.args as unknown[] | undefined)?.[0]).toMatchObject({ providerSessionId: ID, cwd: kept.path });
    // The sandboxes folder holds nothing left behind (no link, no stale folder).
    expect(readdirSync(senv.deps.paths.sandboxes)).toEqual([]);
  });
});
