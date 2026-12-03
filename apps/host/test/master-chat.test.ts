import { afterEach, describe, expect, it } from 'vitest';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { GLOSSARY } from '@idx/protocol/config';
import { adoptMasterWorker } from '../src/work/master-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('IDX-1587 slice 2: the project master chat (host)', () => {
  it('get creates nothing: no master and no chat until ensure (a new chat is a draft until the first send)', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    expect(env.master!.get(env.projectId)).toBeNull();
    expect(env.master!.list()).toEqual([]);
    expect(env.sessions.list({ projectId: env.projectId })).toHaveLength(0);
    expect(env.made).toHaveLength(0);
  });

  it('ensure makes one chat with role master, linked to the project; a second call returns the same chat', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const a = await env.master!.ensure({ projectId: env.projectId });
    expect(a.created).toBe(true);
    const b = await env.master!.ensure({ projectId: env.projectId });
    expect(b).toEqual({ sessionId: a.sessionId, created: false });
    expect(env.sessions.get(a.sessionId).role).toBe('master');
    expect(env.master!.get(env.projectId)).toBe(a.sessionId);
    expect(env.master!.list()).toEqual([{ projectId: env.projectId, sessionId: a.sessionId }]);
    expect(env.sessions.list({ projectId: env.projectId }).filter((s) => s.role === 'master')).toHaveLength(1);
    // an ordinary chat in the same project carries no role
    const other = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.get(other.id).role).toBeUndefined();
  });

  it('two first sends at once still make one chat', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const [a, b] = await Promise.all([env.master!.ensure({ projectId: env.projectId }), env.master!.ensure({ projectId: env.projectId })]);
    expect(a.sessionId).toBe(b.sessionId);
    expect(env.sessions.list({ projectId: env.projectId })).toHaveLength(1);
  });

  it('an archived master is replaced by a new one on the next first send', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const a = await env.master!.ensure({ projectId: env.projectId });
    await env.sessions.archive(a.sessionId);
    expect(env.master!.get(env.projectId)).toBeNull();
    const b = await env.master!.ensure({ projectId: env.projectId });
    expect(b.sessionId).not.toBe(a.sessionId);
    expect(b.created).toBe(true);
  });

  it('Claude: the master starts with the edit and shell tools removed and its instructions in the system prompt', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const { sessionId } = await env.master!.ensure({ projectId: env.projectId });
    await env.sessions.send(sessionId, { text: 'hello' });
    const d = env.made.filter((x) => x.kind === 'claude').at(-1)!;
    const gone = d.started?.disallowedTools ?? [];
    for (const name of ['Edit', 'Write', 'NotebookEdit', 'Bash']) expect(gone).toContain(name);
    expect(d.started?.rulesAppend).toContain(MASTER_CHAT.master.instructions);
    // an ordinary Claude chat keeps every tool
    const plain = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(plain.id, { text: 'hi' });
    const p = env.made.filter((x) => x.kind === 'claude').at(-1)!;
    expect(p.started?.disallowedTools).toBeUndefined();
    expect(p.started?.rulesAppend ?? '').not.toContain(MASTER_CHAT.master.instructions);
  });

  it('another agent: nothing can be removed, the instructions ride the first message once as hidden context', async () => {
    env = makeSessionEnv({ master: true, grok: true, rulesSettings: { sandboxCleanupDays: 0 } });
    const { sessionId } = await env.master!.ensure({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(sessionId, { text: 'one' });
    await env.sessions.send(sessionId, { text: 'two' });
    const d = env.made.filter((x) => x.kind === 'grok').at(-1)!;
    expect(d.started?.disallowedTools).toBeUndefined();
    const sends = d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });
    expect(sends[0]!.context).toContain(MASTER_CHAT.master.instructions);
    expect(sends[1]!.context ?? '').not.toContain(MASTER_CHAT.master.instructions);
  });

  it('the master is named "Team Lead · <project>" from the copy table; the name is locked: the first prompt never replaces it', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const { sessionId } = await env.master!.ensure({ projectId: env.projectId });
    const name = env.projects.get(env.projectId).name;
    expect(env.sessions.get(sessionId).title).toBe(MASTER_CHAT.master.copy.chatTitle(name));
    expect(env.sessions.get(sessionId).titleSource).toBe('user');
    await env.sessions.send(sessionId, { text: 'Make the sidebar calmer and add counters to the landing page.' });
    expect(env.sessions.get(sessionId).title).toBe(MASTER_CHAT.master.copy.chatTitle(name));
    // an ordinary chat is still named from its first prompt
    const plain = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(plain.id, { text: 'Fix the flaky upload test' });
    expect(env.sessions.get(plain.id).title).not.toContain('Team Lead');
  });

  it('IDX-1587 rename: the standing instructions name the roles; the person can rename a coordinator and go back to the default name', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const R = GLOSSARY.roles;
    expect(MASTER_CHAT.master.instructions).toContain(`You are the ${R.teamLead} of this project. The ${R.owner} is the person. The ${R.ceo} is the coordinator above all projects. Chats you hand work to are your ${R.workers}.`);
    expect(MASTER_CHAT.appMaster.instructions).toContain(`You are the ${R.ceo}, the coordinator above all projects.`);
    expect(MASTER_CHAT.appMaster.instructions).toContain(`Each project has a ${R.teamLead}, who hands work to ${R.workers}.`);
    for (const t of [MASTER_CHAT.master.instructions, MASTER_CHAT.appMaster.instructions]) expect(t).not.toMatch(/master/i);
    const { sessionId } = await env.master!.ensure({ projectId: env.projectId });
    const def = MASTER_CHAT.master.copy.chatTitle(env.projects.get(env.projectId).name);
    expect(def).toBe(`Team Lead \u00b7 ${env.projects.get(env.projectId).name}`);
    const named = env.master!.setName(sessionId, '  Site   boss ');
    expect(named.masterName).toBe('Site boss');
    expect(env.sessions.get(sessionId).title).toBe('Site boss');
    expect(env.sessions.list({ projectId: env.projectId }).find((s) => s.id === sessionId)?.masterName).toBe('Site boss');
    // the name does not change what the chat is handed
    expect(env.master!.restrictionFor(sessionId)?.instructions).toBe(MASTER_CHAT.master.instructions);
    const back = env.master!.setName(sessionId, null);
    expect(back.masterName).toBeUndefined();
    expect(env.sessions.get(sessionId).title).toBe(def);
    expect(env.master!.setName(sessionId, '   ').masterName).toBeUndefined();
    expect(() => env.master!.setName('nope', 'x')).toThrow();
  });

  it('IDX-1587: a coordinator made before the name was locked gets its role name back (the CEO and a Team Lead); a name the person typed is never touched', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const lead = await env.master!.ensure({ projectId: env.projectId });
    const named = await env.master!.ensure({ projectId: null });
    const db = env.deps.db;
    db.prepare("UPDATE sessions SET title = 'Session status check', title_source = NULL WHERE id = ?").run(lead.sessionId);
    db.prepare("UPDATE sessions SET title = 'Casual catch-up about recent work', title_source = 'auto-local' WHERE id = ?").run(named.sessionId);
    expect(env.master!.fixDefaultNames()).toBe(2);
    const name = env.projects.get(env.projectId).name;
    expect(env.sessions.get(lead.sessionId).title).toBe(MASTER_CHAT.master.copy.chatTitle(name));
    expect(env.sessions.get(named.sessionId).title).toBe(MASTER_CHAT.appMaster.title);
    expect(env.master!.fixDefaultNames()).toBe(0);
    env.master!.setName(lead.sessionId, 'Site boss');
    db.prepare("UPDATE sessions SET title = 'Something else' WHERE id = ?").run(lead.sessionId);
    expect(env.master!.fixDefaultNames()).toBe(0);
  });

  it('a master\'s worker gets its work item; the workers of any other chat do not', async () => {
    env = makeSessionEnv({ master: true, autoReply: true });
    const { sessionId } = await env.master!.ensure({ projectId: env.projectId });
    const plain = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const calls: unknown[] = [];
    const work = { adoptWorker: (e: unknown) => { calls.push(e); } };
    const e = (mainId: string) => ({ mainId, sessionId: 'w1', projectId: env.projectId, task: 'Do it', itemId: null });
    adoptMasterWorker(env.master!, work, e(plain.id));
    expect(calls).toHaveLength(0);
    adoptMasterWorker(env.master!, work, e(sessionId));
    expect(calls).toEqual([{ sessionId: 'w1', projectId: env.projectId, task: 'Do it', itemId: null }]);
  });
});

describe('IDX-1587 rename: the migration', () => {
  it('adds the name column and rewrites only the default titles the app wrote before (a name the person typed is never touched)', async () => {
    const { default: Database } = await import('better-sqlite3');
    const { migrate, migrations } = await import('../src/db/database.js');
    const at = migrations.findIndex((m) => m.includes('ALTER TABLE master_chats ADD COLUMN name'));
    expect(at).toBeGreaterThan(0);
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < at; v++) { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); }
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'site', '/x/p1', 'repo', 1, 1)`).run();
    const add = (id: string, key: string, title: string) => {
      db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', ?, 'idle', 1, 1, 1)`).run(id, title);
      db.prepare('INSERT INTO master_chats (project_id, session_id, created_at) VALUES (?, ?, 1)').run(key, id);
    };
    add('a', 'p1', 'Master · site'); add('b', '*', 'Master · all projects'); add('c', 'p2', 'Master'); add('d', 'p3', 'Master of my domain');
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('e', 'p1', 'personal', 'claude', 'Master · notes', 'idle', 1, 1, 1)`).run();
    expect(migrate(db as never)).toBe(migrations.length);
    const t = (id: string) => (db.prepare('SELECT title FROM sessions WHERE id = ?').get(id) as { title: string }).title;
    expect([t('a'), t('b'), t('c')]).toEqual(['Team Lead · site', 'CEO', 'Team Lead']);
    expect(t('d')).toBe('Master of my domain'); // a name the person typed: untouched
    expect(t('e')).toBe('Master · notes'); // not a coordinator: untouched
    expect((db.prepare('PRAGMA table_info(master_chats)').all() as Array<{ name: string }>).map((c) => c.name)).toContain('name');
  });
});
