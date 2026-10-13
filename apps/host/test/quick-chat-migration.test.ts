import { describe, expect, it, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { DEFAULT_SESSION_TITLE } from '@idx/protocol/config';
import { ProjectService } from '../src/projects/project-service.js';
import { retitleUntitledChats } from '../src/projects/chat-titles.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

/** IDX-66: one quick chat = one conversation; multi-conversation quick chats become projects in place. */
function setup() {
  env = makeTestEnv();
  const projects = new ProjectService(env.deps);
  const db = env.deps.db;
  let n = 0;
  const session = (projectId: string, title: string, o: { kind?: string; archived?: boolean; prompt?: string } = {}) => {
    const id = `s${++n}`;
    const t = env.tick();
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, pinned, archived)
      VALUES (?, ?, 'personal', ?, ?, 'idle', ?, ?, ?, 0, ?)`).run(id, projectId, o.kind ?? 'claude', title, t, t, t, o.archived ? 1 : 0);
    if (o.prompt !== undefined) {
      db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', ?, ?)")
        .run(`m${id}`, id, JSON.stringify([{ type: 'text', text: o.prompt }]), t);
    }
    return id;
  };
  const counts = () => ({
    projects: (db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n,
    sessions: (db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n,
    messages: (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n,
  });
  return { projects, session, counts, db };
}

describe('IDX-66 quick-chat migration', () => {
  it('turns a quick chat with several conversations into a project in place, losing nothing', async () => {
    const { projects, session, counts, db } = setup();
    const multi = await projects.createSandbox({ name: 'Fix the login bug' });
    const single = await projects.createSandbox({ name: 'One question' });
    const shellOnly = await projects.createSandbox({ name: 'Two with a terminal' });
    const a = session(multi.id, 'Fix the login bug', { prompt: 'fix the login bug' });
    const b = session(multi.id, 'Second try', { prompt: 'try again' });
    session(single.id, 'One question', { prompt: 'hi' });
    session(shellOnly.id, 'Chat', { prompt: 'x' });
    session(shellOnly.id, 'Terminal', { kind: 'shell' });
    session(shellOnly.id, 'Old', { archived: true });
    const before = counts();
    const pathsBefore = db.prepare('SELECT id, path FROM projects ORDER BY id').all();

    const converted = projects.convertMultiChatSandboxes();

    expect(converted.map((p) => p.id)).toEqual([multi.id]);
    expect(projects.get(multi.id)).toMatchObject({ kind: 'repo', name: 'Fix the login bug', path: multi.path, archived: false });
    expect(existsSync(multi.path)).toBe(true);
    expect(projects.get(single.id).kind).toBe('sandbox');
    expect(projects.get(shellOnly.id).kind).toBe('sandbox');
    // Nothing lost: same rows, same folders, both conversations still in the converted project.
    expect(counts()).toEqual(before);
    expect(db.prepare('SELECT id, path FROM projects ORDER BY id').all()).toEqual(pathsBefore);
    expect((db.prepare('SELECT id FROM sessions WHERE project_id = ? ORDER BY id').all(multi.id) as Array<{ id: string }>).map((r) => r.id)).toEqual([a, b]);
    // Idempotent.
    expect(projects.convertMultiChatSandboxes()).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it('converts archived multi-chat quick chats too (they stay archived) and names an untitled one from its first chat', async () => {
    const { projects, session } = setup();
    const p = await projects.createSandbox();
    expect(p.name).toMatch(/^chat-/);
    session(p.id, 'New session');
    session(p.id, 'Refactor the parser');
    projects.archive(p.id);
    projects.convertMultiChatSandboxes();
    expect(projects.get(p.id)).toMatchObject({ kind: 'repo', archived: true, name: 'Refactor the parser' });
  });

  it('saveAsProject is a no-op on a project and broadcasts the change on a quick chat', async () => {
    const { projects } = setup();
    const p = await projects.createSandbox({ name: 'Keep me' });
    const saved = projects.saveAsProject(p.id);
    expect(saved.kind).toBe('repo');
    expect(env.eventsOf('project.changed').at(-1)).toEqual({ project: saved });
    expect(projects.saveAsProject(p.id)).toEqual(saved);
  });

  it('retitles "New session" chats from their first prompt, else "New chat"; titled chats are untouched', async () => {
    const { projects, session, db } = setup();
    const p = await projects.createSandbox({ name: 'x' });
    const withPrompt = session(p.id, 'New session', { prompt: '  hi   there ' });
    const noPrompt = session(p.id, 'New session');
    const defaultWithPrompt = session(p.id, DEFAULT_SESSION_TITLE, { prompt: 'Explain the build' });
    const titled = session(p.id, 'My title', { prompt: 'something else' });
    const term = session(p.id, 'New session', { kind: 'shell' });
    expect(retitleUntitledChats(db)).toBe(3);
    const title = (id: string) => (db.prepare('SELECT title FROM sessions WHERE id = ?').get(id) as { title: string }).title;
    expect(title(withPrompt)).toBe('hi there');
    expect(title(noPrompt)).toBe(DEFAULT_SESSION_TITLE);
    expect(title(defaultWithPrompt)).toBe('Explain the build');
    expect(title(titled)).toBe('My title');
    expect(title(term)).toBe('New session');
    expect(retitleUntitledChats(db)).toBe(0);
  });
});

describe('IDX-66 safety net: a second chat in a quick chat makes it a project', () => {
  it('session.create of a second conversation in a quick chat saves it as a project in place; terminals never count', async () => {
    const { makeSessionEnv } = await import('./session-env.js');
    const senv = makeSessionEnv();
    try {
      const { project } = await senv.sessions.quickStart({});
      // A terminal row is not a conversation.
      senv.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
        VALUES ('t1', ?, 'personal', 'shell', 'Terminal', 'idle', 1, 1, 1)`).run(project.id);
      expect(senv.projects.chatCount(project.id)).toBe(1);
      expect(senv.projects.get(project.id).kind).toBe('sandbox');
      await senv.sessions.create({ projectId: project.id, kind: 'claude' });
      expect(senv.projects.get(project.id)).toMatchObject({ kind: 'repo', path: project.path });
    } finally {
      senv.cleanup();
    }
  });
});

describe('IDX-66 verifier findings', () => {
  it('restoring an archived chat next to another one in a quick chat saves it as a project', async () => {
    const { makeSessionEnv } = await import('./session-env.js');
    const senv = makeSessionEnv();
    try {
      const { project, session } = await senv.sessions.quickStart({});
      senv.deps.db.prepare('UPDATE sessions SET archived = 1 WHERE id = ?').run(session.id);
      await senv.sessions.create({ projectId: project.id, kind: 'claude' });
      expect(senv.projects.get(project.id).kind).toBe('sandbox');
      senv.sessions.unarchive(session.id);
      expect(senv.projects.get(project.id)).toMatchObject({ kind: 'repo', path: project.path });
    } finally {
      senv.cleanup();
    }
  });

  it('startup: titles are fixed before conversion, so an untitled multi-chat quick chat takes a real chat title', async () => {
    const { applyNavMigration } = await import('../src/start-host.js');
    const { projects, session, db } = setup();
    const p = await projects.createSandbox();
    session(p.id, 'New session', { prompt: 'Refactor the parser' });
    session(p.id, 'New session', { prompt: 'and its tests' });
    applyNavMigration(projects, db, () => undefined);
    expect(projects.get(p.id)).toMatchObject({ kind: 'repo', name: 'Refactor the parser' });
  });
});
