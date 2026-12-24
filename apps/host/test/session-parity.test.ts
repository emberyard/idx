import type { SessionStoreFns } from '@idx/adapter-claude';
import type { ClaudeDefaults, HostSettings } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readClaudeDefaults } from '../src/claude/user-settings.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

type SDKSessionInfo = NonNullable<Awaited<ReturnType<SessionStoreFns['getSessionInfo']>>>;
type SessionMessage = Awaited<ReturnType<SessionStoreFns['getSessionMessages']>>[number];

let env: SessionEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

const defaults = (over: Partial<ClaudeDefaults> = {}): (() => ClaudeDefaults) => () => ({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true, ...over });
const settings = (phoneAccessDefault: HostSettings['phoneAccessDefault']): { get(): HostSettings } => ({ get: () => ({ sandboxCleanupDays: 14, phoneAccessDefault }) });

const row = (type: SessionMessage['type'], uuid: string, message: unknown): SessionMessage =>
  ({ type, uuid, session_id: 'p1', message, parent_tool_use_id: null, parent_agent_id: null }) as SessionMessage;

/** A fake ~/.claude/projects: one transcript per conversation, editable by the test (the "terminal"). */
function fakeTranscripts(root: () => string) {
  const files = new Map<string, { info: SDKSessionInfo; rows: SessionMessage[] }>();
  const fns: SessionStoreFns = {
    listSessions: (async (o?: { dir?: string; limit?: number }) => [...files.values()].filter((f) => o?.dir === undefined || f.info.cwd === o.dir)
      .map((f) => f.info).sort((a, b) => b.lastModified - a.lastModified).slice(0, o?.limit ?? Infinity)) as SessionStoreFns['listSessions'],
    getSessionInfo: (async (id: string) => files.get(id)?.info) as SessionStoreFns['getSessionInfo'],
    getSessionMessages: (async (id: string) => { if (api.failReads) throw new Error('EIO'); return files.get(id)?.rows ?? []; }) as SessionStoreFns['getSessionMessages'],
    listSubagents: (async (id: string) => [...(subs.get(id)?.keys() ?? [])]) as NonNullable<SessionStoreFns['listSubagents']>,
    getSubagentMessages: (async (id: string, agent: string) => subs.get(id)?.get(agent) ?? []) as NonNullable<SessionStoreFns['getSubagentMessages']>,
  };
  /** IDX-270: `<session>/subagents/agent-<id>.jsonl`, by session then agent. */
  const subs = new Map<string, Map<string, SessionMessage[]>>();
  const api = {
    fns,
    add(id: string, rows: SessionMessage[], over: Partial<SDKSessionInfo> = {}) {
      files.set(id, { info: { sessionId: id, summary: `Chat ${id}`, lastModified: 1_000, fileSize: 100, cwd: root(), ...over }, rows });
    },
    /** Replace the rows (a terminal /rewind shortens the chain). */
    set(id: string, rows: SessionMessage[]) {
      const f = files.get(id)!;
      f.rows = rows;
      f.info = { ...f.info, lastModified: f.info.lastModified + 10, fileSize: (f.info.fileSize ?? 0) + 7 };
    },
    failReads: false,
    /** A sub-agent's own file; every row names the Agent call it ran under, as the SDK's reader does. */
    addSubagent(id: string, agent: string, rows: SessionMessage[]) { (subs.get(id) ?? subs.set(id, new Map()).get(id)!).set(agent, rows); },
    /** The terminal appends a turn: the file grows and its leaf moves. */
    append(id: string, more: SessionMessage[]) {
      const f = files.get(id)!;
      f.rows = [...f.rows, ...more];
      f.info = { ...f.info, lastModified: f.info.lastModified + 10, fileSize: (f.info.fileSize ?? 0) + 50 };
    },
  };
  return api;
}

describe('IDX-63 environment like the terminal', () => {
  it('a new chat starts in the permission mode from ~/.claude/settings.json; an explicit mode still wins', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults({ permissionMode: 'auto' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(s.permissionMode).toBe('auto');
    expect(env.lastDriver().started?.mode).toBe('auto');
    const t = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'plan' });
    expect(t.permissionMode).toBe('plan');
  });

  it('no Claude settings → ask, as before', async () => {
    env = makeSessionEnv();
    expect((await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).permissionMode).toBe('ask');
  });

  it('asks for thinking summaries unless the user turned them off', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults({ showThinkingSummaries: false }) });
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.lastDriver().started?.thinkingDisplay).toBeUndefined();
  });

  it('profile env vars (API_KEY_21ST) reach the Claude process start options', async () => {
    env = makeSessionEnv();
    await env.profiles.setEnv('personal', 'API_KEY_21ST', 'k-21st');
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.lastDriver().started?.profileEnv).toEqual({ API_KEY_21ST: 'k-21st' });
  });

  it('readClaudeDefaults maps defaultMode and the two flags, and never throws', () => {
    const read = (json: string) => () => json;
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"defaultMode":"auto"},"remoteControlAtStartup":true,"showThinkingSummaries":true}') }))
      .toEqual({ permissionMode: 'auto', remoteControlAtStartup: true, showThinkingSummaries: true, allowRuleCount: 0 });
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"defaultMode":"acceptEdits"},"showThinkingSummaries":false}') }))
      .toEqual({ permissionMode: 'accept-edits', remoteControlAtStartup: false, showThinkingSummaries: false, allowRuleCount: 0 });
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"defaultMode":"weird"}}') }).permissionMode).toBeNull();
    expect(readClaudeDefaults({ home: '/h', read: () => { throw new Error('ENOENT'); } }))
      .toEqual({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true, allowRuleCount: 0 });
    expect(readClaudeDefaults({ home: '/h', read: read('not json') }).permissionMode).toBeNull();
    // IDX-1269: only the number of allow rules leaves the file (they run without a card in Ask first; the mode menu says so).
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"allow":["Bash(rm *)","Read",3]}}') }).allowRuleCount).toBe(2);
  });
});

describe('IDX-63 queued messages', () => {
  it('a queued message is shown but not stored; withdrawn → message_removed; delivered → stored', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.events.emit('message', { id: 'q1', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'also' }], ts: 5, queued: true });
    const shown = env.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'message');
    expect(shown.at(-1)).toMatchObject({ message: { id: 'q1', queued: true } });
    // Not a stored message (the database never holds it); ticket 199: a reload still shows it, as waiting, from the outbox.
    const store = (env.sessions as unknown as { store: { listMessages(id: string, o: object): Array<{ id: string }> } }).store;
    expect(store.listMessages(s.id, { limit: 100 }).some((m) => m.id === 'q1')).toBe(false);
    expect(env.sessions.messages(s.id).messages.filter((m) => m.id === 'q1')).toEqual([expect.objectContaining({ queued: true, heldBy: 'cli' })]);
    d.events.emit('messageRemoved', { id: 'q1' });
    expect(env.eventsOf('session.event').map((e) => e.event)).toContainEqual({ type: 'message_removed', messageId: 'q1' });
    // ticket 199: a removal the user did not ask for (the CLI dropped it) is handed back, never silently lost.
    expect(env.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'message').at(-1)).toMatchObject({ type: 'message', message: { id: 'q1', paused: { reason: expect.any(String) } } });
    d.events.emit('message', { id: 'q2', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'later' }], ts: 6 });
    expect(env.sessions.messages(s.id).messages.some((m) => m.id === 'q2')).toBe(true);
  });

  it('cancelQueued asks the running driver', async () => {
    env = makeSessionEnv({ configure: (d) => { d.cancelAnswer = true; } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(await env.sessions.cancelQueued(s.id, 'q1')).toEqual({ cancelled: true });
    expect(env.lastDriver().calls.find((c) => c.method === 'cancelQueued')?.args).toEqual(['q1']);
  });
});

describe('IDX-63 phone access', () => {
  it('follows remoteControlAtStartup by default and shows the link', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults({ remoteControlAtStartup: true }), settings: settings('follow-claude'), configure: (d) => { d.remote = { url: 'https://claude.ai/code/x' }; } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setImmediate(r));
    expect(env.sessions.phoneState(s.id)).toEqual({ status: 'on', url: 'https://claude.ai/code/x' });
    expect(env.eventsOf('session.event').some((e) => e.event.type === 'phone' && e.event.phone.status === 'on')).toBe(true);
    expect(await env.sessions.setPhoneAccess(s.id, false)).toEqual({ status: 'off' });
    expect(env.sessions.get(s.id).phoneAccess).toBe(false);
  });

  it('off by default when Claude Code has it off; a per-chat switch turns it on; errors are shown', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults(), settings: settings('follow-claude') });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setImmediate(r));
    expect(env.lastDriver().calls.some((c) => c.method === 'setRemoteControl')).toBe(false);
    expect(await env.sessions.setPhoneAccess(s.id, true)).toEqual({ status: 'on' });
    env.lastDriver().remote = { fail: 'not signed in to claude.ai' };
    expect(await env.sessions.setPhoneAccess(s.id, true)).toEqual({ status: 'error', error: 'not signed in to claude.ai' });
  });

  it('IDX-phone: with nothing chosen the default is Off, even when Claude has remoteControlAtStartup on', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults({ remoteControlAtStartup: true }), settings: { get: () => ({ sandboxCleanupDays: 14 }) } as { get(): HostSettings } });
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setImmediate(r));
    expect(env.lastDriver().calls.some((c) => c.method === 'setRemoteControl')).toBe(false);
  });

  it('IDX-phone: turning it on names the remote session "<project> — <title>"; an untitled chat sends no name', async () => {
    env = makeSessionEnv({ settings: settings('off') });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setPhoneAccess(s.id, true);
    expect(env.lastDriver().calls.filter((c) => c.method === 'setRemoteControl').at(-1)?.args).toEqual([true, undefined]);
    env.sessions.rename(s.id, 'Fix login bug');
    await env.sessions.setPhoneAccess(s.id, true);
    const name = env.lastDriver().calls.filter((c) => c.method === 'setRemoteControl').at(-1)?.args[1];
    expect(name).toMatch(/ — Fix login bug$/);
  });

  it('Settings "off" beats remoteControlAtStartup', async () => {
    env = makeSessionEnv({ claudeDefaults: defaults({ remoteControlAtStartup: true }), settings: settings('off') });
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setImmediate(r));
    expect(env.lastDriver().calls.some((c) => c.method === 'setRemoteControl')).toBe(false);
  });
});

describe('IDX-63 terminal chats', () => {
  const terminalRows = [
    row('user', 'u1', { role: 'user', content: 'remember PINEAPPLE' }),
    row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'noted.' }] }),
  ];

  it('lists a project folder\'s terminal chats; the automatic list skips old ones and ones already in IDX', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    const now = env.deps.now();
    t.add('p-new', terminalRows, { lastModified: now - 1000, gitBranch: 'main', firstPrompt: 'remember PINEAPPLE' });
    t.add('p-old', terminalRows, { lastModified: now - 60 * 86_400_000 });
    const all = await env.sessions.terminalChats({ projectId: env.projectId });
    expect(all.map((c) => c.providerSessionId)).toEqual(['p-new', 'p-old']);
    expect(all[0]).toMatchObject({ title: 'Chat p-new', gitBranch: 'main', projectId: env.projectId });
    expect((await env.sessions.terminalChats({ recentOnly: true })).map((c) => c.providerSessionId)).toEqual(['p-new']);
    const imported = await env.sessions.importTerminal(env.projectId, 'p-new');
    expect((await env.sessions.terminalChats({ recentOnly: true }))).toEqual([]);
    expect((await env.sessions.terminalChats({ projectId: env.projectId }))[0]).toMatchObject({ providerSessionId: 'p-new', sessionId: imported.id });
  });

  it('import shows the history and the next send resumes the same conversation (no fork); importing twice opens the same chat', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns, claudeDefaults: defaults({ permissionMode: 'auto' }) });
    t.add('p1', terminalRows);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    expect(s).toMatchObject({ providerSessionId: 'p1', title: 'Chat p1', permissionMode: 'auto', kind: 'claude' });
    expect(env.sessions.messages(s.id).messages.map((m) => m.id)).toEqual(['u1', 'msg_1']);
    expect((await env.sessions.importTerminal(env.projectId, 'p1')).id).toBe(s.id);
    await env.sessions.send(s.id, { text: 'what was it?' });
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: 'p1', fork: false });
  });

  it('IDX-270 import restores the sub-agent steps (they live in the CLI\'s subagents folder), each under its Agent call', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', [
      row('user', 'u1', { role: 'user', content: 'map the callers' }),
      row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { subagent_type: 'Explore', description: 'Map callers', prompt: 'Find them' } }] }),
      row('user', 'u2', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_agent', content: 'Found 3 callers.' }] }),
    ]);
    const sub = (type: SessionMessage['type'], uuid: string, message: unknown): SessionMessage => ({ ...row(type, uuid, message), parent_tool_use_id: 'toolu_agent', timestamp: '2026-10-18T10:00:05.000Z' } as SessionMessage);
    t.addSubagent('p1', 'agent-a1', [
      sub('user', 's0', { role: 'user', content: 'Find them' }),
      sub('assistant', 's1', { id: 'msg_s1', content: [{ type: 'tool_use', id: 'toolu_g', name: 'Grep', input: { pattern: 'sync' } }] }),
      sub('user', 's2', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_g', content: 'a.ts:1' }] }),
    ]);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    const msgs = env.sessions.messages(s.id).messages;
    expect(msgs.filter((m) => m.parentToolUseId === 'toolu_agent').map((m) => m.id)).toEqual(['msg_s1', 'tool:toolu_g']);
    expect(msgs.find((m) => m.id === 'msg_s1')?.ts).toBe(Date.parse('2026-10-18T10:00:05.000Z'));
    // the main chain is unchanged: prompt, the Agent call, its result
    expect(msgs.filter((m) => !m.parentToolUseId).map((m) => m.id)).toEqual(['u1', 'msg_1', 'tool:toolu_agent']);
  });

  it('terminal changes are detected before the next send: history reloaded behind a marker, the stale CLI restarted', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', terminalRows);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'hi from IDX' }); // resumes (driver #1)
    const first = env.lastDriver();
    // While IDX's CLI idles, the terminal resumes the same conversation and adds a turn.
    t.append('p1', [
      row('user', 'u9', { role: 'user', content: 'Remember PINEAPPLE-42' }),
      row('assistant', 'a9', { id: 'msg_9', content: [{ type: 'text', text: 'noted.' }] }),
    ]);
    await env.sessions.send(s.id, { text: 'what codeword?' });
    const msgs = env.sessions.messages(s.id).messages;
    const marker = msgs.find((m) => m.role === 'system' && m.parts.some((p) => p.type === 'synced'));
    expect(marker?.parts).toEqual([{ type: 'synced', source: 'terminal', count: 2 }]);
    expect(msgs.map((m) => m.id)).toEqual(expect.arrayContaining(['u9', 'msg_9']));
    expect(first.calls.some((c) => c.method === 'stop')).toBe(true);
    const second = env.lastDriver();
    expect(second).not.toBe(first);
    expect(second.resumedFrom).toEqual({ providerSessionId: 'p1', fork: false });
    expect(second.calls.some((c) => c.method === 'send')).toBe(true);
  });

  it('IDX-270 a sub-agent run made in the terminal is caught up quietly: its steps appear, the marker still counts only the main turns', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', terminalRows);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'hi from IDX' });
    t.append('p1', [
      row('user', 'u9', { role: 'user', content: 'map it' }),
      row('assistant', 'a9', { id: 'msg_9', content: [{ type: 'tool_use', id: 'toolu_x', name: 'Agent', input: { prompt: 'p' } }] }),
    ]);
    t.addSubagent('p1', 'agent-x', [{ ...row('assistant', 's1', { id: 'msg_s9', content: [{ type: 'text', text: 'reading' }] }), parent_tool_use_id: 'toolu_x' } as SessionMessage]);
    await env.sessions.send(s.id, { text: 'next' });
    const msgs = env.sessions.messages(s.id).messages;
    expect(msgs.find((m) => m.id === 'msg_s9')?.parentToolUseId).toBe('toolu_x');
    expect(msgs.find((m) => m.parts.some((p) => p.type === 'synced'))?.parts).toEqual([{ type: 'synced', source: 'terminal', count: 2 }]);
  });

  it('no outside change → no marker and the running CLI is kept', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', terminalRows);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'one' });
    const d = env.lastDriver();
    await env.sessions.send(s.id, { text: 'two' });
    expect(env.lastDriver()).toBe(d);
    expect(env.sessions.messages(s.id).messages.some((m) => m.parts.some((p) => p.type === 'synced'))).toBe(false);
  });
});

describe('IDX-63 verifier follow-ups', () => {
  const rowsHi = [
    row('user', 'u1', { role: 'user', content: 'hi' }),
    row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'hello' }] }),
  ];

  it('a user message delivered after the previous result opens its own diff turn', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    const calls: string[] = [];
    const orig = env.sessions.snapshots.beginTurn.bind(env.sessions.snapshots);
    env.sessions.snapshots.beginTurn = (sid, cwd) => { calls.push(sid); orig(sid, cwd); };
    d.events.emit('status', { status: 'working' });
    d.events.emit('message', { id: 'late', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'late' }], ts: 9 });
    expect(calls).toEqual([s.id]);
  });

  it('a crash turns phone access off', async () => {
    env = makeSessionEnv({ settings: settings('on'), claudeDefaults: defaults(), configure: (d) => { d.remote = { url: 'https://claude.ai/code/x' }; } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await new Promise((r) => setImmediate(r));
    expect(env.sessions.phoneState(s.id).status).toBe('on');
    env.lastDriver().events.emit('failure', { message: 'Claude process exited unexpectedly' });
    expect(env.sessions.phoneState(s.id)).toEqual({ status: 'off' });
  });

  it('turning phone access on for a stopped chat asks the CLI once', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns, claudeDefaults: defaults(), settings: settings('follow-claude'), configure: (d) => { d.remote = { url: 'https://claude.ai/code/y' }; } });
    t.add('p1', rowsHi);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    expect(await env.sessions.setPhoneAccess(s.id, true)).toEqual({ status: 'on', url: 'https://claude.ai/code/y' });
    expect(env.lastDriver().calls.filter((c) => c.method === 'setRemoteControl')).toHaveLength(1);
  });

  it('rows the CLI keeps but IDX never showed (before what IDX shows) are not "from terminal"', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', rowsHi);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'go' });
    // The transcript holds an old interrupt note IDX never displayed, then the terminal's new turn.
    t.set('p1', [
      row('user', 'u1', { role: 'user', content: 'hi' }),
      row('user', 'uI', { role: 'user', content: '[Request interrupted by user for tool use]' }),
      row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'hello' }] }),
      row('user', 'u9', { role: 'user', content: 'from the terminal' }),
      row('assistant', 'a9', { id: 'msg_9', content: [{ type: 'text', text: 'ok' }] }),
    ]);
    await env.sessions.send(s.id, { text: 'again' });
    const msgs = env.sessions.messages(s.id).messages;
    expect(msgs.find((m) => m.parts.some((p) => p.type === 'synced'))?.parts).toEqual([{ type: 'synced', source: 'terminal', count: 2 }]);
    expect(msgs.some((m) => m.id === 'uI')).toBe(false);
  });

  it('a terminal rewind (shorter transcript) restarts the running CLI', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', [...rowsHi, row('user', 'u2', { role: 'user', content: 'more' }), row('assistant', 'a2', { id: 'msg_2', content: [{ type: 'text', text: 'sure' }] })]);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'one' });
    const first = env.lastDriver();
    t.set('p1', rowsHi);
    await env.sessions.send(s.id, { text: 'two' });
    expect(first.calls.some((c) => c.method === 'stop')).toBe(true);
    expect(env.lastDriver()).not.toBe(first);
  });

  it('a failed import leaves nothing behind, and a retry imports cleanly', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', rowsHi);
    t.failReads = true;
    await expect(env.sessions.importTerminal(env.projectId, 'p1')).rejects.toThrow('EIO');
    expect(env.sessions.list({ projectId: env.projectId })).toHaveLength(0);
    t.failReads = false;
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    expect(env.sessions.messages(s.id).messages).toHaveLength(2);
  });

  it('an imported chat with no user text still resumes its conversation (never starts a new one)', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    t.add('p1', [row('assistant', 'a1', { id: 'msg_1', content: [{ type: 'text', text: 'hello' }] })]);
    const s = await env.sessions.importTerminal(env.projectId, 'p1');
    await env.sessions.send(s.id, { text: 'hi' });
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: 'p1', fork: false });
  });

  it('import takes the mode the window resolved (Always use Bypass)', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns, claudeDefaults: defaults({ permissionMode: 'auto' }) });
    t.add('p1', rowsHi);
    expect((await env.sessions.importTerminal(env.projectId, 'p1', 'bypass')).permissionMode).toBe('bypass');
  });

  it('IDX\'s own newer chats never hide a terminal chat from the automatic list', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    const now = env.deps.now();
    t.add('term-old', rowsHi, { lastModified: now - 3 * 86_400_000 });
    for (let i = 0; i < 31; i += 1) {
      t.add(`idx-${i}`, [row('user', `u-${i}`, { role: 'user', content: 'x' })], { lastModified: now - i * 1000 });
      await env.sessions.importTerminal(env.projectId, `idx-${i}`);
    }
    expect((await env.sessions.terminalChats({ recentOnly: true })).map((c) => c.providerSessionId)).toEqual(['term-old']);
  });
});

describe('nothing is ever silently not saved (13 Oct)', () => {
  const notSaved = (e: SessionEnv, id: string) => e.sessions.messages(id).messages.filter((m) => m.id.startsWith('notice:not-saved:'));

  it('a finished turn with no transcript on disk shows one clear warning in the chat', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns, checkTranscripts: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.events.emit('providerSession', { providerSessionId: 'never-written' });
    for (let i = 0; i < 2; i++) { d.events.emit('status', { status: 'working' }); d.events.emit('status', { status: 'idle' }); }
    await vi.waitFor(() => expect(notSaved(env!, s.id)).toHaveLength(1));
    const part = notSaved(env, s.id)[0]!.parts[0]!;
    expect(part).toMatchObject({ type: 'notice', tone: 'error', title: "Claude Code isn't saving this chat" });
  });

  it('a transcript that is being written: no warning; a failed turn never warns', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns, checkTranscripts: true });
    t.add('p-ok', [row('user', 'u1', { role: 'user', content: 'hi' })]);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.events.emit('providerSession', { providerSessionId: 'p-ok' });
    d.events.emit('status', { status: 'working' });
    d.events.emit('status', { status: 'idle' });
    const s2 = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d2 = env.lastDriver();
    d2.events.emit('providerSession', { providerSessionId: 'p-missing' });
    d2.events.emit('status', { status: 'working' });
    d2.events.emit('status', { status: 'error', attention: 'error', detail: 'API down' });
    await new Promise((r) => setTimeout(r, 50));
    expect(notSaved(env, s.id)).toEqual([]);
    expect(notSaved(env, s2.id)).toEqual([]);
  });

  it('off without the real CLI (fake driver runs write no transcript)', async () => {
    const t = fakeTranscripts(() => env!.root);
    env = makeSessionEnv({ claudeSessions: t.fns });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.events.emit('providerSession', { providerSessionId: 'never-written' });
    d.events.emit('status', { status: 'working' });
    d.events.emit('status', { status: 'idle' });
    await new Promise((r) => setTimeout(r, 50));
    expect(notSaved(env, s.id)).toEqual([]);
  });
});
