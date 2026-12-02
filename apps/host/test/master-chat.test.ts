import { afterEach, describe, expect, it } from 'vitest';
import { MASTER_CHAT } from '@idx/protocol/config-master';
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

  it('the master is named "Master · <project>" from the copy table; the name is locked: the first prompt never replaces it', async () => {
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
    expect(env.sessions.get(plain.id).title).not.toContain('Master');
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
