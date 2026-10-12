import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('session commands', () => {
  it('send maps the input to the driver, which persists the user message via its event', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const { messageId } = await env.sessions.send(s.id, { text: 'hi', images: ['/tmp/shot.png'] });
    const history = env.sessions.messages(s.id).messages;
    expect(history[0]).toEqual({ id: messageId, sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'hi' }, { type: 'image', path: '/tmp/shot.png' }], ts: 1000 });
    expect(history[1]?.role).toBe('assistant');
    expect(history).toHaveLength(2);
    expect(env.lastDriver().calls.find((c) => c.method === 'send')?.args).toEqual([{ text: 'hi', imagePaths: ['/tmp/shot.png'] }]);
    expect(env.sessions.get(s.id).status).toBe('done');
  });

  it('maps delivery "redirect" to the contract redirect flag', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'stop that', delivery: 'redirect' });
    await env.sessions.send(s.id, { text: 'later', delivery: 'queue' });
    expect(env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args)).toEqual([
      [{ text: 'stop that', redirect: true }], [{ text: 'later' }],
    ]);
  });

  it('send fails on archived sessions and marks error when the driver throws', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().send = async () => { throw new Error('pipe closed'); };
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toThrow('pipe closed');
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'error', lastError: 'Send failed: pipe closed' });
    await env.sessions.archive(s.id);
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('answers permissions with the contract PermissionAnswer and returns to working when none remain', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'a', tool: 'Bash' });
    d.requestPermission({ id: 'b', tool: 'Edit' });
    const a = await env.sessions.answerPermission(s.id, 'a', 'allow');
    expect(a.resolvedAs).toBe('allow');
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    await env.sessions.answerPermission(s.id, 'b', 'always');
    expect(env.sessions.get(s.id).status).toBe('working');
    expect(env.attention.list()).toEqual([]);
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args)).toEqual([['a', { decision: 'allow' }], ['b', { decision: 'always' }]]);
    await expect(env.sessions.answerPermission(s.id, 'a', 'deny')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(env.sessions.answerPermission(s.id, 'zzz', 'deny')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('passes a deny reason, question answers and a plan approval mode through; the mode lands on the row (ticket 64)', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'deny', tool: 'Bash' });
    d.requestPermission({ id: 'q', tool: 'AskUserQuestion', isQuestion: true });
    d.requestPermission({ id: 'plan', tool: 'ExitPlanMode' });
    await env.sessions.answerPermission(s.id, 'deny', 'deny', { message: 'Archive instead', mode: 'bypass' });
    await env.sessions.answerPermission(s.id, 'q', 'allow', { answers: { 'Which?': ['A', 'B'] } });
    await env.sessions.answerPermission(s.id, 'plan', 'allow', { mode: 'accept-edits' });
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args)).toEqual([
      ['deny', { decision: 'deny', message: 'Archive instead' }],
      ['q', { decision: 'allow', answers: { 'Which?': ['A', 'B'] } }],
      ['plan', { decision: 'allow', mode: 'accept-edits' }],
    ]);
    expect(env.sessions.get(s.id).permissionMode).toBe('accept-edits');
  });

  it('resolves the row itself when the driver does not echo permissionResolved', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'a', tool: 'Bash' });
    d.answerPermission = () => undefined;
    expect((await env.sessions.answerPermission(s.id, 'a', 'deny')).resolvedAs).toBe('deny');
  });

  it('interrupts and changes model/mode on the live driver and the row', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.interrupt(s.id);
    expect((await env.sessions.setModel(s.id, 'opus')).model).toBe('opus');
    expect((await env.sessions.setMode(s.id, 'plan')).permissionMode).toBe('plan');
    expect(env.lastDriver().calls.map((c) => c.method)).toEqual(['start', 'interrupt', 'setModel', 'setMode']);
  });

  it('every new mode reaches the live driver, persists on the row and survives a store reload', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'accept-edits' });
    expect(env.lastDriver().started?.mode).toBe('accept-edits');
    for (const mode of ['bypass', 'dont-ask', 'auto', 'ask'] as const) {
      expect((await env.sessions.setMode(s.id, mode)).permissionMode).toBe(mode);
    }
    expect(env.lastDriver().calls.filter((c) => c.method === 'setMode').map((c) => c.args[0])).toEqual(['bypass', 'dont-ask', 'auto', 'ask']);
    await env.sessions.setMode(s.id, 'bypass');
    expect(env.deps.db.prepare('SELECT permission_mode AS m FROM sessions WHERE id = ?').get(s.id)).toEqual({ m: 'bypass' });
  });
});
