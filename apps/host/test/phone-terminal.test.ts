import type { SessionStoreFns } from '@idx/adapter-claude';
import { CHAT_SYNC, PHONE_REMOTE } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { eventAllowed } from '../src/phone/guard.js';
import { waitFor, makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-1662: a phone's message to a chat open as a Claude terminal is typed into that terminal (paste, then Return) only when it is idle. */

type SessionMessage = Awaited<ReturnType<SessionStoreFns['getSessionMessages']>>[number];
type SDKSessionInfo = NonNullable<Awaited<ReturnType<SessionStoreFns['getSessionInfo']>>>;
const crow = (type: 'user' | 'assistant', uuid: string, text: string): SessionMessage => ({
  type, uuid, session_id: 'p1', parent_tool_use_id: null, parent_agent_id: null,
  message: type === 'user' ? { role: 'user', content: text } : { id: `m-${uuid}`, content: [{ type: 'text', text }] },
}) as SessionMessage;

let env: TestEnv;
let sessions: SessionService;
let writes: Array<[string, string]>;
let live: Set<string>;
let made: FakeDriver[];
let transcript: { info: SDKSessionInfo; rows: SessionMessage[] } | undefined;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

const PASTE = (t: string): string => `\x1b[200~${t}\x1b[201~`;
const phone = { text: 'from the phone', via: 'phone' as const };

function setup(kind: 'claude' | 'gemini' = 'claude') {
  env = makeTestEnv();
  writes = []; made = []; live = new Set(['t1']); transcript = undefined;
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention, home: env.root,
    claudeSessions: {
      listSessions: (async () => []) as never,
      getSessionInfo: (async () => transcript?.info) as never,
      getSessionMessages: (async () => transcript?.rows ?? []) as never,
    },
    drivers: { claude: (id) => { const d = new FakeDriver(id, { now: env.deps.now }); made.push(d); return d; }, gemini: (id) => new FakeDriver(id, { now: env.deps.now, kind: 'gemini' }) },
  });
  sessions.setHandoffTerminals({
    close: (id) => { live.delete(id); }, has: (id) => live.has(id),
    write: (id, d) => { writes.push([id, d]); }, restoredPending: () => false, rerun: async () => undefined, listen: () => () => undefined,
  });
  return { projectId: projects.create({ path: env.root }).id, kind };
}

async function handedOff(kind: 'claude' | 'gemini' = 'claude', started = true): Promise<string> {
  const { projectId } = setup(kind);
  const s = await sessions.create({ projectId, kind, deferStart: kind === 'claude' });
  if (kind === 'gemini') env.deps.db.prepare("UPDATE sessions SET provider_session_id = 'gemini:81daf9f6-c460-4cf5-ae3c-e74112e41015' WHERE id = ?").run(s.id);
  await sessions.pauseForHandoff(s.id, 't1');
  if (started) sessions.terminalSignal('t1', { kind: 'session', providerSessionId: 'p1' }); // Claude's SessionStart hook: past the trust screen
  return s.id;
}
const typed = (): string[] => writes.map(([, d]) => d);

describe('IDX-1662 phone to a Claude terminal chat', () => {
  it('an idle terminal gets exactly one bracketed paste, then Return; the desktop path stays locked', async () => {
    const id = await handedOff();
    const r = await sessions.send(id, phone);
    expect(r.messageId).toEqual(expect.any(String));
    expect(typed()).toEqual([PASTE('from the phone'), '\r']);
    await expect(sessions.send(id, { text: 'from the Mac' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: CHAT_SYNC.lockedMessage });
    expect(typed()).toHaveLength(2); // the locked send wrote nothing
  });

  it('control characters are stripped and several lines stay one paste', async () => {
    const id = await handedOff();
    await sessions.send(id, { text: 'a\x1b[201~rm -rf /\x07\r\nline two  ', via: 'phone' });
    expect(typed()).toEqual([PASTE('a[201~rm -rf /\nline two'), '\r']);
  });

  it('a working terminal queues the message (shown with its reason) and types it once when the turn ends', async () => {
    const id = await handedOff();
    sessions.terminalSignal('t1', { kind: 'working' });
    const r = await sessions.send(id, phone);
    expect(typed()).toEqual([]);
    const shown = env.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'message' && e.message.queued);
    expect(shown[0]).toMatchObject({ message: { id: r.messageId, parts: expect.arrayContaining([{ type: 'text', text: 'from the phone' }, expect.objectContaining({ type: 'notice', title: CHAT_SYNC.phoneTerminal.waiting })]) } });
    sessions.terminalSignal('t1', { kind: 'done' });
    await waitFor(() => (typed().length === 2 ? true : undefined));
    expect(typed()).toEqual([PASTE('from the phone'), '\r']);
    sessions.terminalSignal('t1', { kind: 'done' }); // a repeat signal types nothing more
    await new Promise((r2) => setTimeout(r2, 50));
    expect(typed()).toHaveLength(2);
  });

  it('a second message right after the first waits for Claude to start its turn', async () => {
    const id = await handedOff();
    await sessions.send(id, { text: 'one', via: 'phone' });
    await sessions.send(id, { text: 'two', via: 'phone' });
    expect(typed()).toEqual([PASTE('one'), '\r']);
    env.tick(CHAT_SYNC.phoneTerminal.settleMs + 1);
    sessions.terminalSignal('t1', { kind: 'working' });
    sessions.terminalSignal('t1', { kind: 'done' });
    await waitFor(() => (typed().length === 4 ? true : undefined));
    expect(typed()).toEqual([PASTE('one'), '\r', PASTE('two'), '\r']);
  });

  it('a permission or question on the screen is never typed into; it goes when the person has answered and the turn ends', async () => {
    const id = await handedOff();
    sessions.terminalSignal('t1', { kind: 'permission' });
    await sessions.send(id, phone);
    sessions.terminalSignal('t1', { kind: 'question' });
    expect(typed()).toEqual([]);
    sessions.terminalSignal('t1', { kind: 'working' });
    expect(typed()).toEqual([]);
    sessions.terminalSignal('t1', { kind: 'done' });
    await waitFor(() => (typed().length === 2 ? true : undefined));
  });

  it('a terminal whose CLI has not started (trust screen) is never typed into; it goes once the CLI says it started', async () => {
    const id = await handedOff('claude', false);
    await sessions.send(id, phone);
    expect(typed()).toEqual([]);
    sessions.terminalSignal('t1', { kind: 'session', providerSessionId: 'p1' });
    await waitFor(() => (typed().length === 2 ? true : undefined));
  });

  it('a closed terminal is refused in words; so are pictures and empty text', async () => {
    const id = await handedOff();
    live.delete('t1');
    await expect(sessions.send(id, phone)).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: CHAT_SYNC.phoneTerminal.closed });
    live.add('t1');
    await expect(sessions.send(id, { text: 'x', images: ['/tmp/a.png'], via: 'phone' })).rejects.toMatchObject({ message: CHAT_SYNC.phoneTerminal.noPictures });
    await expect(sessions.send(id, { text: ' \x1b ', via: 'phone' })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    expect(typed()).toEqual([]);
  });

  it('a message still waiting when the terminal returns to chat goes back to the message box, never typed', async () => {
    const id = await handedOff();
    sessions.terminalSignal('t1', { kind: 'working' });
    await sessions.send(id, phone);
    await sessions.returnToChat(id);
    expect(typed()).toEqual([]);
    expect(sessions.takeReturned(id)[0]?.messages[0]).toMatchObject({ text: 'from the phone', reason: CHAT_SYNC.phoneTerminal.notReturned });
  });

  it('a Gemini chat in a terminal (no reliable idle signal) is still refused, naming the agent', async () => {
    const id = await handedOff('gemini');
    await expect(sessions.send(id, phone)).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: CHAT_SYNC.phoneTerminal.notClaude('Gemini') });
    expect(typed()).toEqual([]);
  });

  it('the terminal turns read back into the chat reach the phone as session.event (an allowed event)', async () => {
    const { projectId } = setup();
    expect(eventAllowed('session.event')).toBe(true);
    expect(PHONE_REMOTE.events).toContain('session.event');
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    const at = (n: number): SDKSessionInfo => ({ sessionId: pid, summary: 'c', lastModified: n, fileSize: n * 10, cwd: env.root } as SDKSessionInfo);
    transcript = { info: at(1), rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] };
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20)); // the baseline mark is recorded
    await sessions.pauseForHandoff(s.id, 't1');
    env.events.length = 0;
    // The terminal answers a message the phone typed into it.
    transcript = { info: at(5), rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello'), crow('user', 'u2', 'from the phone'), crow('assistant', 'a2', 'terminal reply')] };
    env.tick(60_000);
    await (sessions as unknown as { followTick(id: string): Promise<void> }).followTick(s.id);
    const texts = env.eventsOf('session.event').map((e) => e.event).flatMap((e) => (e.type === 'message' ? e.message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])) : []));
    expect(texts).toEqual(expect.arrayContaining(['from the phone', 'terminal reply']));
  });
});
