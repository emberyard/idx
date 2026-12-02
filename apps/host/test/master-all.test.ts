import { afterEach, describe, expect, it } from 'vitest';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { WorkService, type WorkSession } from '../src/work/work-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

let env: SessionEnv;
afterEach(async () => { await env?.sessions.stopAll(); env?.cleanup(); });

describe('IDX-1587 slice 4: the app-level master (host)', () => {
  it('get and list create nothing; ensure with no project makes ONE chat, linked under the app key, in a sandbox and never in a project folder', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    expect(env.master!.get(null)).toBeNull();
    const a = await env.master!.ensure({ projectId: null });
    expect(a.created).toBe(true);
    expect(a.project?.quick).toBe(true);
    expect(a.project?.id).not.toBe(env.projectId);
    expect(a.project?.path).not.toBe(env.root);
    const b = await env.master!.ensure({ projectId: null });
    expect(b.sessionId).toBe(a.sessionId);
    expect(b.created).toBe(false);
    expect(env.master!.get(null)).toBe(a.sessionId);
    expect(env.master!.list()).toEqual([{ projectId: null, sessionId: a.sessionId }]);
    const s = env.sessions.get(a.sessionId);
    expect(s).toMatchObject({ role: 'master', masterScope: 'all', projectId: a.project?.id });
    // a project's master is a different chat and is not marked as the app-level one
    const p = await env.master!.ensure({ projectId: env.projectId });
    expect(p.sessionId).not.toBe(a.sessionId);
    expect(env.sessions.get(p.sessionId).masterScope).toBeUndefined();
    expect(env.master!.get(env.projectId)).toBe(p.sessionId);
    expect(env.sessions.list({}).filter((x) => x.masterScope === 'all')).toHaveLength(1);
  });

  it('two first sends at once still make one app-level master', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const [a, b] = await Promise.all([env.master!.ensure({ projectId: null }), env.master!.ensure({ projectId: null })]);
    expect(a.sessionId).toBe(b.sessionId);
    expect(env.sessions.list({}).filter((x) => x.masterScope === 'all')).toHaveLength(1);
  });

  it('draft rule: nothing exists before the first send', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    expect(env.master!.get(null)).toBeNull();
    expect(env.made).toHaveLength(0);
    expect(env.sessions.list({})).toHaveLength(0);
  });

  it('Claude: edit and shell tools removed, and the app-level instructions (not the project ones) handed', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const { sessionId } = await env.master!.ensure({ projectId: null });
    await env.sessions.send(sessionId, { text: 'what is everyone doing' });
    const d = env.made.filter((x) => x.kind === 'claude').at(-1)!;
    for (const name of ['Edit', 'Write', 'NotebookEdit', 'Bash']) expect(d.started?.disallowedTools ?? []).toContain(name);
    expect(d.started?.rulesAppend).toContain(MASTER_CHAT.appMaster.instructions);
    expect(d.started?.rulesAppend ?? '').not.toContain(MASTER_CHAT.master.instructions);
  });

  it('the instructions name the routes: state from all projects, hand-off to the project master, no project, find first, links as returned', () => {
    const t = MASTER_CHAT.appMaster.instructions;
    for (const w of ['idx_work_list', 'idx_chats_list', 'idx_chat_send', 'idx_chat_create', 'idx_work_find', 'Never edit files', 'exactly as the tools return them']) expect(t).toContain(w);
  });

  it('switched off: ensure is refused and get answers none', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const made = await env.master!.ensure({ projectId: null });
    expect(made.created).toBe(true);
    (env.master as unknown as { d: { allowed: () => boolean } }).d.allowed = () => false;
    expect(env.master!.get(null)).toBeNull();
    await expect(env.master!.ensure({ projectId: null })).rejects.toThrow();
  });
});

describe('IDX-1587 slice 4: work.countsByProject (the one per-project count)', () => {
  let tenv: TestEnv;
  afterEach(() => tenv?.cleanup());
  const make = (on = true) => {
    tenv = makeTestEnv();
    const db = tenv.deps.db;
    seedProject(db, 'p1'); seedProject(db, 'p2');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, quick) VALUES ('q1', 'chat-q1', '/tmp/q1', 'sandbox', 1, 1, 1)").run();
    const sessions = new Map<string, WorkSession>();
    const svc = new WorkService({
      db, now: tenv.deps.now, log: () => undefined, allowed: () => on, session: (id) => sessions.get(id), needs: () => new Map([['w1', 'approve' as const]]), did: () => null,
      searchChats: () => [], quick: (id) => id === 'q1', changed: () => undefined,
    });
    const chat = (id: string, projectId: string, status: WorkSession['status'] = 'idle'): void => {
      sessions.set(id, { id, projectId, title: id, kind: 'claude', status, archived: false, createdAt: 1, lastEventAt: tenv.deps.now() });
    };
    return { svc, chat };
  };

  it('one row per project that has items, plus a row for chats with no project; chats of a quick sandbox fold into it', () => {
    const { svc, chat } = make();
    chat('w1', 'p1'); chat('w2', 'p1', 'working'); chat('w3', 'p2'); chat('w4', 'q1', 'working');
    svc.create({ title: 'a', ownerChatId: 'w1' });
    svc.create({ title: 'b', ownerChatId: 'w2' });
    const done = svc.create({ title: 'c', ownerChatId: 'w3' });
    svc.update({ id: done.id, closed: true });
    svc.create({ title: 'd', ownerChatId: 'w4' });
    svc.create({ title: 'e', projectId: null });
    const rows = svc.countsByProject();
    const by = (id: string | null) => rows.find((r) => r.projectId === id);
    expect(by('p1')).toEqual({ projectId: 'p1', open: 2, needsYou: 1, working: 1, done: 0 });
    expect(by('p2')).toEqual({ projectId: 'p2', open: 0, needsYou: 0, working: 0, done: 1 });
    expect(by(null)).toEqual({ projectId: null, open: 2, needsYou: 0, working: 1, done: 0 });
    expect(rows.find((r) => r.projectId === 'q1')).toBeUndefined();
    // the same rule as work.counts for any one project
    expect(svc.counts({ projectId: 'p1' })).toEqual({ open: 2, needsYou: 1, done: 0 });
  });

  it('always has the no-project row; switched off it is empty counts', () => {
    const { svc } = make(false);
    expect(svc.countsByProject()).toEqual([{ projectId: null, open: 0, needsYou: 0, working: 0, done: 0 }]);
    const on = make(true);
    expect(on.svc.countsByProject()).toEqual([{ projectId: null, open: 0, needsYou: 0, working: 0, done: 0 }]);
  });

  it('IDX-1587 rename: the CEO can be renamed and goes back to its default name', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const a = await env.master!.ensure({ projectId: null });
    expect(MASTER_CHAT.appMaster.title).toBe('CEO');
    expect(env.master!.setName(a.sessionId, 'Chief').masterName).toBe('Chief');
    expect(env.sessions.get(a.sessionId)).toMatchObject({ masterScope: 'all', masterName: 'Chief', title: 'Chief' });
    const back = env.master!.setName(a.sessionId, null);
    expect(back.masterName).toBeUndefined();
    expect(back.title).toBe(MASTER_CHAT.appMaster.title);
    expect(env.master!.restrictionFor(a.sessionId)?.instructions).toBe(MASTER_CHAT.appMaster.instructions);
  });
});
