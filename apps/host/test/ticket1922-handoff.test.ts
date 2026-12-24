import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { HANDOVER } from '@idx/protocol/config-handover';
import { linkContinued, runHandover } from '../src/context/handover.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** ticket 1922: a hand-off never doubles work and never loses what it carries. */
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });
const ledger = { forks: () => ({ parent: null }) };
const userTexts = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user').map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : p.type === 'image' ? `[${p.path}]` : '')).join(''));

describe('ticket 1922: hand-off', () => {
  it('the host keeps the carried conversation: the first message from any client has it once, the next does not', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true });
    const from = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(from.id, { text: 'the header spacing is wrong' });
    const { session, pack } = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: from.id, profileId: ACCOUNTS.defaultIds.grok, kind: 'grok' });
    await env.sessions.send(session.id, { text: '/model x' });
    env.lastDriver().setStatus({ status: 'done' });
    await env.sessions.send(session.id, { text: 'go on' });
    env.lastDriver().setStatus({ status: 'done' });
    await env.sessions.send(session.id, { text: 'and more' });
    const [command, first, second] = userTexts(session.id);
    expect(command).toBe('/model x');
    expect(first).toBe(`${pack.text}\ngo on`);
    expect(second).toBe('and more');
  });

  it('the earlier chat is archived only once the new agent has taken a message', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true });
    const from = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(from.id, { text: 'hello' });
    const { session } = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: from.id, profileId: ACCOUNTS.defaultIds.grok, kind: 'grok', replaces: true });
    expect(env.sessions.get(from.id).archived).toBe(false);
    await env.sessions.send(session.id, { text: 'go on' });
    expect(env.sessions.get(from.id).archived).toBe(true);
  });

  it('a window that already quotes it does not get it twice', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true });
    const from = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(from.id, { text: 'hello' });
    const { session, pack } = await runHandover({ sessions: env.sessions, ledger }, { fromChatId: from.id, profileId: ACCOUNTS.defaultIds.grok, kind: 'grok' });
    await env.sessions.send(session.id, { text: `${pack.text}\ngo on` });
    expect(userTexts(session.id)).toEqual([`${pack.text}\ngo on`]);
  });

  it('the old chat loses its wait and says why', async () => {
    env = makeSessionEnv({ autoReply: true, grok: true, wireLimit: true });
    const from = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const child = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    env.limitResume!.arm(from.id, env.deps.now() + 3_600_000);
    linkContinued({ sessions: env.sessions, ledger: { linkFork: () => undefined }, resume: env.limitResume! }, from.id, child.id);
    expect(env.limitResume!.list()).toEqual([]);
    expect(JSON.stringify(env.sessions.messages(from.id).messages)).toContain(HANDOVER.copy.noRestart(env.sessions.get(child.id).title).slice(0, 12));
  });

  it('a refused message is sent again with its pictures', async () => {
    env = makeSessionEnv({ gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: 'look at this', images: ['/tmp/a.png'] });
    env.lastDriver().setStatus({ status: 'done' });
    await env.sessions.sendAgain(s.id, 'look at this');
    expect(userTexts(s.id)).toEqual(['look at this[/tmp/a.png]', 'look at this[/tmp/a.png]']);
  });

  it('switching account mid-turn hands the queued message back instead of leaving it Queued for ever', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'and then this' });
    const other = await env.profiles.create('claude-subscription', 'Work');
    await env.sessions.setAccount(s.id, other.id);
    expect(env.sessions.messages(s.id).messages.filter((m) => m.queued && !m.paused)).toEqual([]);
  });
});
