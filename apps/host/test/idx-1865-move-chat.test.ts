import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_CONTINUE_COPY } from '@idx/protocol/config-limit-continue';
import { classifyStartFailure } from '@idx/protocol/config-start-failure';
import type { Message } from '@idx/protocol/schemas';
import { buildForkPack, turnsOf } from '../src/context/fork-pack.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const REFUSAL = 'This session belongs to another account, so nothing was sent. Send a message to choose which account to use.';
/** The fake CLI takes the message, produces nothing and dies with these words. */
const PROMPT = `!crash ${REFUSAL}`;
let env: SessionEnv;
afterEach(async () => { await env?.sessions.stopAll(); env?.cleanup(); });

const calls = (method: string) => env.made.flatMap((d) => d.calls).filter((c) => c.method === method).map((c) => c.args[0] as { allowAccountSwitch?: boolean; text?: string });
const work = () => env.profiles.create('claude-subscription', 'Work Max');

describe('ticket 1865: a moved chat keeps the permission to continue', () => {
  it('asks for the switch when the chat was moved before its first turn reported usage, until a turn is answered there', async () => {
    env = makeSessionEnv();
    const to = await work();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.setAccount(s.id, to.id);
    expect(calls('resume').at(-1)?.allowAccountSwitch).toBe(true);
    const again = async () => { await (env.sessions as unknown as { stop(id: string): Promise<void> }).stop(s.id); await env.sessions.resume(s.id); };
    await again();
    expect(calls('resume').at(-1)?.allowAccountSwitch).toBe(true); // still nothing answered
    env.lastDriver().events.emit('message', { id: 'a1', sessionId: s.id, role: 'assistant', ts: env.deps.now(), parts: [{ type: 'text', text: 'done' }] });
    await again();
    expect(calls('resume').at(-1)?.allowAccountSwitch).toBeUndefined();
  });

  it('knows the refusal and continues once, sending the unsent message exactly once', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(env.sessions.continueOnSignIn(s.id)).rejects.toThrow(); // only after a refusal
    await env.sessions.send(s.id, { text: PROMPT });
    expect(classifyStartFailure(env.sessions.get(s.id).lastError ?? '')).toBe('other-sign-in');
    expect(calls('resume')).toEqual([]);
    const [one, two] = await Promise.all([env.sessions.continueOnSignIn(s.id), env.sessions.continueOnSignIn(s.id)]);
    expect([one.resent, two.resent]).toEqual([true, false]);
    expect(calls('resume').map((c) => c.allowAccountSwitch)).toEqual([true]);
    expect(calls('send').filter((c) => c.text === PROMPT)).toHaveLength(2); // the refused one and one resend
  });
});

describe('ticket 1865: a refusal never resends a turn that ran, and the click allows one launch', () => {
  const row = (sessionId: string, role: 'assistant' | 'tool', part: Message['parts'][number]) => ({ id: `${role}-${Math.random()}`, sessionId, role, ts: env.deps.now(), parts: [part] });
  it.each([
    ['ran a tool', 'tool', { type: 'tool_result', id: 't1', output: 'ok', isError: false }],
    ['answered with the same words in a reply', 'assistant', { type: 'text', text: 'The CLI says: this session belongs to another account.' }],
  ] as const)('does not resend a prompt whose turn %s', async (_name, role, part) => {
    env = makeSessionEnv({ holdPrefix: 'hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hold this message' });
    env.lastDriver().events.emit('message', row(s.id, role, part) as never);
    env.lastDriver().events.emit('failure', { message: REFUSAL });
    expect((await env.sessions.continueOnSignIn(s.id)).resent).toBe(false);
    expect(calls('send')).toHaveLength(1);
  });

  it('a launch that fails after the click leaves no permission for the next resume', async () => {
    let fail = false;
    env = makeSessionEnv({ configure: (d) => { if (fail) d.failResume = new Error('spawn failed'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: PROMPT });
    fail = true;
    expect((await env.sessions.continueOnSignIn(s.id)).resent).toBe(false);
    fail = false;
    await (env.sessions as unknown as { stop(id: string): Promise<void> }).stop(s.id);
    await env.sessions.resume(s.id);
    expect(calls('resume').map((c) => c.allowAccountSwitch)).toEqual([true, undefined]);
  });
});

describe('ticket 1865: a second hand-off does not nest the first', () => {
  const m = (role: 'user' | 'assistant', text: string): Message => ({ id: `${role}${text.length}`, sessionId: 's', role, ts: 1, parts: [{ type: 'text', text }] });
  it('unwraps a pack sent as "Pasted text"', () => {
    const a = buildForkPack({ chatId: 'a', title: 'A', cli: 'Claude', entries: [], messages: [m('user', 'first ask of A'), m('assistant', 'reply')], transcriptPath: null });
    const sent = `carry on\n\nPasted text:\n\`\`\`\n${a.text}\n\`\`\``;
    expect(turnsOf([m('user', sent), m('assistant', 'ok')])[0]!.ask).toBe('carry on');
    const b = buildForkPack({ chatId: 'b', title: 'B', cli: 'Grok', entries: [], messages: [m('user', sent), m('assistant', 'ok')], transcriptPath: null });
    expect(b.text).not.toContain('first ask of A');
  });
});

describe('ticket 1865: one limit hit writes one pair of notes', () => {
  it('ignores the second limit row of the same turn', async () => {
    env = makeSessionEnv({ wireLimit: true, holdPrefix: 'hold', limitSettings: () => ({ limitContinueMode: 'ask' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hold on' });
    const limit = (id: string): Message => ({ id, sessionId: s.id, role: 'system', ts: env.deps.now(), parts: [{ type: 'notice', kind: 'limit', title: 'You have hit your weekly limit', limitStatus: 'rejected' }] });
    for (const id of ['l1', 'l2']) { env.sessions.addRow(s.id, limit(id)); env.limitContinue!.onNotice(s.id); await env.limitContinue!.flush(); }
    const notes = env.sessions.messages(s.id, { limit: 80 }).messages.flatMap((x) => x.parts.flatMap((p) => (p.type === 'notice' && p.title === LIMIT_CONTINUE_COPY.waitingForYou ? [p.title] : [])));
    expect(notes).toHaveLength(1);
  });
});

describe('ticket 1865: the terminal hand-off after a move', () => {
  const claudeCli = (version: string) => ({ ensure: async () => '/bin/claude', versionOf: () => version }) as never;
  const handoffAfterMove = async (version: string, move: boolean) => {
    env = makeSessionEnv({ claudeCli: claudeCli(version), checkTranscripts: false });
    const to = await work();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    if (move) await env.sessions.setAccount(s.id, to.id);
    return env.sessions.pauseForHandoff(s.id);
  };
  it('carries the permission only for a moved chat and a CLI that has the flag', async () => {
    expect((await handoffAfterMove('2.1.354', true)).allowAccountSwitch).toBe(true);
    await env.sessions.stopAll(); env.cleanup();
    expect((await handoffAfterMove('2.1.354', false)).allowAccountSwitch).toBeUndefined();
    await env.sessions.stopAll(); env.cleanup();
    expect((await handoffAfterMove('2.1.300', true)).allowAccountSwitch).toBeUndefined();
  });
});
