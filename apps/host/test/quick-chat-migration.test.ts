import { describe, expect, it, afterEach, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { DEFAULT_SESSION_TITLE } from '@idx/protocol/config';
import { ProjectService } from '../src/projects/project-service.js';
import { retitleUntitledChats } from '../src/projects/chat-titles.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

// IDX-707: these tests create sandboxes, and every sandbox runs a real `git init` (product behaviour, asserted below). It takes
// ~60 ms idle but several seconds when the Mac is saturated (a parallel build, other test files), over the 5 s default. A hang here
// is forever, so a 30 s bound still catches one and ends the false failures.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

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

describe('IDX-108/110 sandbox normalisation (every start, idempotent)', () => {
  it('a multi-conversation quick chat shows under Projects in place, losing nothing; one-chat quick chats stay quick', async () => {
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

    const changed = projects.normalizeSandboxes();

    expect(changed.map((p) => p.id)).toEqual([multi.id]);
    // Still IDX's sandbox (kind, folder), now a sandbox project.
    expect(projects.get(multi.id)).toMatchObject({ kind: 'sandbox', quick: false, name: 'Fix the login bug', path: multi.path, archived: false });
    expect(existsSync(multi.path)).toBe(true);
    expect(projects.get(single.id)).toMatchObject({ kind: 'sandbox', quick: true });
    expect(projects.get(shellOnly.id)).toMatchObject({ kind: 'sandbox', quick: true });
    expect(counts()).toEqual(before);
    expect(db.prepare('SELECT id, path FROM projects ORDER BY id').all()).toEqual(pathsBefore);
    expect((db.prepare('SELECT id FROM sessions WHERE project_id = ? ORDER BY id').all(multi.id) as Array<{ id: string }>).map((r) => r.id)).toEqual([a, b]);
    expect(projects.normalizeSandboxes()).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it('v0.1.15 quick chats "saved as a project in place" (kind repo inside the sandboxes folder) become sandbox projects', async () => {
    const { projects, db } = setup();
    const p = await projects.createSandbox({ name: 'Saved in place' });
    db.prepare("UPDATE projects SET kind = 'repo', quick = 0 WHERE id = ?").run(p.id);
    const outside = projects.create({ path: env.root });
    projects.normalizeSandboxes();
    expect(projects.get(p.id)).toMatchObject({ kind: 'sandbox', quick: false, path: p.path });
    expect(projects.get(outside.id)).toMatchObject({ kind: 'repo', quick: false });
  });

  it('converts archived and pinned quick chats too, and names an untitled one from its first chat', async () => {
    const { projects, session, db } = setup();
    const p = await projects.createSandbox();
    expect(p.name).toMatch(/^chat-/);
    session(p.id, 'New session');
    session(p.id, 'Refactor the parser');
    projects.archive(p.id);
    const pinned = await projects.createSandbox({ name: 'Pinned before v13' });
    db.prepare('UPDATE projects SET pinned = 1 WHERE id = ?').run(pinned.id);
    projects.normalizeSandboxes();
    expect(projects.get(p.id)).toMatchObject({ kind: 'sandbox', quick: false, archived: true, name: 'Refactor the parser' });
    expect(projects.get(pinned.id)).toMatchObject({ kind: 'sandbox', quick: false });
  });

  it('saveAsProject lists a quick chat under Projects (folder and kind stay); a no-op otherwise', async () => {
    const { projects } = setup();
    const p = await projects.createSandbox({ name: 'Keep me' });
    expect(p.quick).toBe(true);
    const saved = projects.saveAsProject(p.id);
    expect(saved).toMatchObject({ kind: 'sandbox', quick: false, path: p.path });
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
    expect(title(withPrompt)).toBe('Hi there');
    expect(title(noPrompt)).toBe(DEFAULT_SESSION_TITLE);
    expect(title(defaultWithPrompt)).toBe('Explain the build');
    expect(title(titled)).toBe('My title');
    expect(title(term)).toBe('New session');
    expect(retitleUntitledChats(db)).toBe(0);
  });
});

describe('IDX-110: a quick chat that gets a second chat shows under Projects (one-way)', () => {
  it('session.create of a second conversation lists it under Projects in place; terminals never count', async () => {
    const { makeSessionEnv } = await import('./session-env.js');
    const senv = makeSessionEnv();
    try {
      const { project } = await senv.sessions.quickStart({});
      expect(project.quick).toBe(true);
      senv.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
        VALUES ('t1', ?, 'personal', 'shell', 'Terminal', 'idle', 1, 1, 1)`).run(project.id);
      expect(senv.projects.chatCount(project.id)).toBe(1);
      expect(senv.projects.get(project.id).quick).toBe(true);
      await senv.sessions.create({ projectId: project.id, kind: 'claude' });
      expect(senv.projects.get(project.id)).toMatchObject({ kind: 'sandbox', quick: false, path: project.path });
      // A third, fourth… chat: unlimited, nothing else changes.
      await senv.sessions.create({ projectId: project.id, kind: 'claude' });
      expect(senv.projects.chatCount(project.id)).toBe(3);
    } finally {
      senv.cleanup();
    }
  });

  it('restoring an archived chat next to another one lists it under Projects; archiving back never makes it quick again', async () => {
    const { makeSessionEnv } = await import('./session-env.js');
    const senv = makeSessionEnv();
    try {
      const { project, session } = await senv.sessions.quickStart({});
      senv.deps.db.prepare('UPDATE sessions SET archived = 1 WHERE id = ?').run(session.id);
      const second = await senv.sessions.create({ projectId: project.id, kind: 'claude' });
      expect(senv.projects.get(project.id).quick).toBe(true);
      senv.sessions.unarchive(session.id);
      expect(senv.projects.get(project.id)).toMatchObject({ kind: 'sandbox', quick: false, path: project.path });
      await senv.sessions.archive(second.id);
      expect(senv.projects.get(project.id).quick).toBe(false);
    } finally {
      senv.cleanup();
    }
  });

  it('pinning a quick chat lists it under Projects', async () => {
    const { projects } = setup();
    const p = await projects.createSandbox();
    expect(projects.setPinned(p.id, true)).toMatchObject({ kind: 'sandbox', quick: false, pinned: true });
    expect(projects.setPinned(p.id, false).quick).toBe(false);
  });

  it('startup: titles are fixed before normalising, so an untitled multi-chat quick chat takes a real chat title', async () => {
    const { applyNavMigration } = await import('../src/start-host.js');
    const { projects, session, db } = setup();
    const p = await projects.createSandbox();
    session(p.id, 'New session', { prompt: 'Refactor the parser' });
    session(p.id, 'New session', { prompt: 'and its tests' });
    applyNavMigration(projects, db, () => undefined);
    expect(projects.get(p.id)).toMatchObject({ kind: 'sandbox', quick: false, name: 'Refactor the parser' });
  });
});
