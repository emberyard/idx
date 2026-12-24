import { afterEach, describe, expect, it } from 'vitest';
import { hiddenContext } from '@idx/protocol/cli-markup';
import { WORKING_RULES } from '@idx/protocol/config';
import type { HostSettings } from '@idx/protocol/schemas';
import { composePack } from '@idx/protocol/working-rules';
import { PROJECT_CONTEXT, projectContextLine } from '@idx/protocol/config-project-context';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const base = (): HostSettings => ({ sandboxCleanupDays: 0 });
const BUILTIN = composePack().text;
/** IDX-1836: the hidden "where you are" line every chat gets, apart from the rules pack (it is not a rule and the rules switch does not turn it off). */
const whereOf = (e: SessionEnv): string => projectContextLine({ name: e.projects.get(e.projectId).name, path: e.projects.get(e.projectId).path, kind: e.projects.get(e.projectId).kind });
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const sentOf = (e: SessionEnv, kind: 'claude' | 'gemini' | 'grok' | 'cursor') => e.made.filter((d) => d.kind === kind).at(-1)!;
const sendCalls = (d: ReturnType<typeof sentOf>) => d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });

describe('IDX-547 working rules: delivery by CLI', () => {
  it('Claude: the pack rides the system prompt at launch (rulesAppend); no hidden message; recorded as sent', async () => {
    env = makeSessionEnv({ rulesSettings: base(), autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    const d = sentOf(env, 'claude');
    expect(d.started?.rulesAppend).toBe(`${whereOf(env)}\n\n${BUILTIN}`);
    expect(sendCalls(d)[0]).toEqual({ text: 'hello' });
    expect(env.rules!.forChat(s.id, 'claude', env.projectId)).toMatchObject({ channel: 'system-prompt', enabled: true, sent: { text: BUILTIN, ruleIds: composePack().ruleIds } });
  });

  for (const kind of ['gemini', 'grok', 'cursor'] as const) {
    it(`${kind}: no start option; the pack is the hidden context of the FIRST message only`, async () => {
      env = makeSessionEnv({ rulesSettings: base(), gemini: true, grok: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      expect(env.rules!.forChat(s.id, kind, env.projectId)).toMatchObject({ channel: 'first-turn', enabled: true, pending: BUILTIN });
      expect(env.rules!.forChat(s.id, kind, env.projectId).sent).toBeUndefined();
      await env.sessions.send(s.id, { text: 'one' });
      const d = sentOf(env, kind);
      expect(d.started?.rulesAppend).toBeUndefined();
      expect(sendCalls(d)[0]).toEqual({ text: 'one', context: hiddenContext(`${whereOf(env)}\n\n${BUILTIN}`) });
      expect(env.rules!.forChat(s.id, kind, env.projectId).sent).toMatchObject({ text: BUILTIN });
      await env.sessions.send(s.id, { text: 'two' });
      expect(sendCalls(d)[1]).toEqual({ text: 'two' });
    });
  }

  it('master switch off: nothing reaches any CLI and the chat says disabled', async () => {
    env = makeSessionEnv({ rulesSettings: { ...base(), workingRulesEnabled: false }, grok: true });
    const c = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(c.id, { text: 'a' });
    await env.sessions.send(g.id, { text: 'b' });
    expect(sentOf(env, 'claude').started?.rulesAppend).toBe(whereOf(env));
    expect(sendCalls(sentOf(env, 'grok'))[0]).toEqual({ text: 'b', context: hiddenContext(whereOf(env)) });
    expect(env.rules!.forChat(g.id, 'grok', env.projectId)).toMatchObject({ enabled: false, pending: '' });
    expect(env.rules!.forChat(g.id, 'grok', env.projectId).sent).toBeUndefined();
  });

  it('layers: a project override beats the user layer for that project only; edited text is what is sent', async () => {
    const settings: HostSettings = { ...base(), workingRules: { 'parallel-thinking': { text: 'USER TEXT' } }, workingRulesByProject: {} };
    env = makeSessionEnv({ rulesSettings: settings, grok: true });
    settings.workingRulesByProject = { [env.projectId]: { 'parallel-thinking': { text: 'PROJECT TEXT' }, 'verify-before-done': { on: true } } };
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(g.id, { text: 'go' });
    const ctx = sendCalls(sentOf(env, 'grok'))[0]!.context!;
    expect(ctx).toContain('PROJECT TEXT');
    expect(ctx).not.toContain('USER TEXT');
    expect(ctx).toContain(`## ${WORKING_RULES.rules[3]!.title}`);
    expect(env.rules!.state().rules.find((r) => r.id === 'parallel-thinking')).toMatchObject({ text: 'USER TEXT', source: 'user' });
    expect(env.rules!.state(env.projectId).rules.find((r) => r.id === 'parallel-thinking')).toMatchObject({ text: 'PROJECT TEXT', source: 'project' });
  });

  it('a message that fails to send is not recorded as sent', async () => {
    env = makeSessionEnv({ rulesSettings: base(), grok: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.resume(g.id).catch(() => undefined);
    const d = sentOf(env, 'grok');
    d.send = async () => { throw new Error('boom'); };
    await expect(env.sessions.send(g.id, { text: 'x' })).rejects.toThrow('boom');
    expect(env.rules!.sent(g.id)).toBeUndefined();
  });
});

describe('IDX-1271 every agent program learns which chat it is; the agents that take it get the app\'s server', () => {
  it('the env goes to every launch; the server spec goes to Claude, Cursor, Gemini and Grok', async () => {
    const spec = { name: 'idx', command: '/App/IDX', args: ['/b.js'], env: { IDX_CHAT_ID: 'x' }, readTools: [] };
    env = makeSessionEnv({ rulesSettings: base(), autoReply: true, grok: true, gemini: true, chatLaunch: (s) => ({ env: { IDX_CHAT_ID: s.id, IDX_CHAT_TOKEN: `t-${s.id}` }, idxServer: spec }) });
    const c = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    const cu = await env.sessions.create({ projectId: env.projectId, kind: 'cursor' });
    const ge = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(c.id, { text: 'a' });
    await env.sessions.send(g.id, { text: 'b' });
    await env.sessions.send(cu.id, { text: 'c' });
    await env.sessions.send(ge.id, { text: 'd' });
    expect(sentOf(env, 'cursor').started?.idxServer).toEqual(spec);
    expect(sentOf(env, 'gemini').started?.idxServer).toEqual(spec);
    expect(sentOf(env, 'claude').started?.profileEnv).toMatchObject({ IDX_CHAT_ID: c.id, IDX_CHAT_TOKEN: `t-${c.id}` });
    expect(sentOf(env, 'claude').started?.idxServer).toEqual(spec);
    expect(sentOf(env, 'grok').started?.profileEnv).toMatchObject({ IDX_CHAT_ID: g.id, IDX_CHAT_TOKEN: `t-${g.id}` });
    expect(sentOf(env, 'grok').started?.idxServer).toEqual(spec);
  });
  it('off (null) adds nothing', async () => {
    env = makeSessionEnv({ rulesSettings: base(), autoReply: true, chatLaunch: () => null });
    const c = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(c.id, { text: 'a' });
    expect(sentOf(env, 'claude').started?.profileEnv).not.toHaveProperty('IDX_CHAT_ID');
    expect(sentOf(env, 'claude').started?.idxServer).toBeUndefined();
  });

  it('a worker does not get the server, so it cannot start workers of its own', async () => {
    const spec = { name: 'idx', command: '/App/IDX', args: ['/b.js'], env: { IDX_CHAT_ID: 'x' }, readTools: [] };
    const children = new Set<string>();
    env = makeSessionEnv({
      rulesSettings: base(), autoReply: true,
      chatLaunch: (s) => ({ env: { IDX_CHAT_ID: s.id, IDX_CHAT_TOKEN: `t-${s.id}` }, idxServer: spec }),
      orchestration: { statusChanged: () => undefined, isChild: (id) => children.has(id) },
    });
    const lead = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const worker = await env.sessions.create({ projectId: env.projectId, kind: 'claude', worker: true });
    const again = await env.sessions.create({ projectId: env.projectId, kind: 'claude', deferStart: true });
    children.add(again.id);
    await env.sessions.resume(again.id);
    const of = (id: string) => env.made.find((d) => d.sessionId === id);
    expect(of(lead.id)?.started?.idxServer).toEqual(spec);
    expect(of(worker.id)?.started?.idxServer).toBeUndefined();
    expect(of(worker.id)?.started?.profileEnv).toMatchObject({ IDX_CHAT_ID: worker.id });
    expect(of(again.id)?.started?.idxServer).toBeUndefined();
  });
});

describe('IDX-1836 every chat is told where it is (nothing is restricted)', () => {
  it('a sandbox chat is told it is a scratch folder apart from the other projects; a repo chat is not', async () => {
    env = makeSessionEnv({ rulesSettings: base(), grok: true });
    const sb = await env.projects.createSandbox({ name: 'scratch-one' });
    const g = await env.sessions.create({ projectId: sb.id, kind: 'grok' });
    await env.sessions.send(g.id, { text: 'go' });
    const ctx = sendCalls(sentOf(env, 'grok'))[0]!.context!;
    expect(ctx.startsWith(`<system-reminder>\nYou are working in the project "${sb.name}" at ${sb.path}.`)).toBe(true);
    expect(ctx).toContain(PROJECT_CONTEXT.copy.sandbox);
    expect(ctx).toContain(PROJECT_CONTEXT.copy.others);
    const repo = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(repo.id, { text: 'go' });
    expect(sendCalls(sentOf(env, 'grok')).at(-1)!.context).not.toContain(PROJECT_CONTEXT.copy.sandbox);
  });

  it('Claude gets the line in its system prompt at every launch, ahead of the rules; no hidden message', async () => {
    env = makeSessionEnv({ rulesSettings: base(), autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    expect(sentOf(env, 'claude').started?.rulesAppend?.startsWith(whereOf(env))).toBe(true);
    expect(sendCalls(sentOf(env, 'claude'))[0]).toEqual({ text: 'hello' });
  });

  it('it comes with the first message only, and the rules switch does not turn it off', async () => {
    env = makeSessionEnv({ rulesSettings: { ...base(), workingRulesEnabled: false }, gemini: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(g.id, { text: 'one' });
    await env.sessions.send(g.id, { text: 'two' });
    expect(sendCalls(sentOf(env, 'gemini'))).toEqual([{ text: 'one', context: hiddenContext(whereOf(env)) }, { text: 'two' }]);
  });

  it('projectContextLine: name and path, sandbox wording only for a sandbox', () => {
    expect(projectContextLine({ name: 'Alpha', path: '/p/alpha', kind: 'repo' })).toBe('You are working in the project "Alpha" at /p/alpha. Other projects exist on this computer; only look at or touch them when the person asks.');
    expect(projectContextLine({ name: 'x', path: '/s/x', kind: 'sandbox' })).toContain('This is a scratch folder');
  });
});
