import type { SessionStoreFns } from '@idx/adapter-claude';
import type { ClaudeDefaults, HostSettings } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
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
    listSessions: (async (o?: { dir?: string }) => [...files.values()].filter((f) => o?.dir === undefined || f.info.cwd === o.dir).map((f) => f.info)) as SessionStoreFns['listSessions'],
    getSessionInfo: (async (id: string) => files.get(id)?.info) as SessionStoreFns['getSessionInfo'],
    getSessionMessages: (async (id: string) => files.get(id)?.rows ?? []) as SessionStoreFns['getSessionMessages'],
  };
  return {
    fns,
    add(id: string, rows: SessionMessage[], over: Partial<SDKSessionInfo> = {}) {
      files.set(id, { info: { sessionId: id, summary: `Chat ${id}`, lastModified: 1_000, fileSize: 100, cwd: root(), ...over }, rows });
    },
    /** The terminal appends a turn: the file grows and its leaf moves. */
    append(id: string, more: SessionMessage[]) {
      const f = files.get(id)!;
      f.rows = [...f.rows, ...more];
      f.info = { ...f.info, lastModified: f.info.lastModified + 10, fileSize: (f.info.fileSize ?? 0) + 50 };
    },
  };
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
      .toEqual({ permissionMode: 'auto', remoteControlAtStartup: true, showThinkingSummaries: true });
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"defaultMode":"acceptEdits"},"showThinkingSummaries":false}') }))
      .toEqual({ permissionMode: 'accept-edits', remoteControlAtStartup: false, showThinkingSummaries: false });
    expect(readClaudeDefaults({ home: '/h', read: read('{"permissions":{"defaultMode":"weird"}}') }).permissionMode).toBeNull();
    expect(readClaudeDefaults({ home: '/h', read: () => { throw new Error('ENOENT'); } }))
      .toEqual({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true });
    expect(readClaudeDefaults({ home: '/h', read: read('not json') }).permissionMode).toBeNull();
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
    expect(env.sessions.messages(s.id).messages.some((m) => m.id === 'q1')).toBe(false);
    d.events.emit('messageRemoved', { id: 'q1' });
    expect(env.eventsOf('session.event').map((e) => e.event).at(-1)).toEqual({ type: 'message_removed', messageId: 'q1' });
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
