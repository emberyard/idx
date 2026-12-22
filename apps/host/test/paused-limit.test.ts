import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { SENDING } from '@idx/protocol/config';
import { pausedMessages, makeSessionEnv, type SessionEnv } from './session-env.js';

/** ticket 1878: what waits when a plan limit hits pauses, and goes at the reset only when the chat continues by itself there. */
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const HOUR = 3_600_000;
const wait = () => new Promise((r) => setTimeout(r, 30));

async function atLimit(auto: boolean, kind: 'claude' | 'gemini') {
  env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, wireLimit: true, limitSettings: () => ({ limitContinueMode: auto ? 'auto' : 'ask' }) });
  const s = await env.sessions.create({ projectId: env.projectId, kind });
  await env.sessions.send(s.id, { text: '!hold build it' });
  await env.sessions.send(s.id, { text: 'first waiting' });
  await env.sessions.send(s.id, { text: 'second waiting' });
  const resetsAt = env.deps.now() + HOUR;
  env.lastDriver().events.emit('message', { id: randomUUID(), sessionId: s.id, role: 'system', ts: env.deps.now(), parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', tone: 'error', limitStatus: 'rejected', resetsAt }] });
  await wait();
  await env.limitContinue!.flush();
  await env.lastDriver().interrupt(); // the refused turn ends
  await wait();
  return { s, resetsAt };
}

const users = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user' && !m.queued).map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));

describe('ticket 1878: messages queued when a plan limit is hit', () => {
  for (const kind of ['claude', 'gemini'] as const) {
    it(`${kind}: they pause, the row says when, and they go out in order after the chat continues`, async () => {
      const { s, resetsAt } = await atLimit(true, kind);
      expect(pausedMessages(env.sessions, s.id)[0]!.messages.map((m) => [m.text, m.reason])).toEqual([['first waiting', SENDING.returned.limit], ['second waiting', SENDING.returned.limit]]);
      expect(env.sessions.messages(s.id).messages.filter((m) => m.paused).map((m) => m.paused!.resumeAt)).toEqual([resetsAt, resetsAt]);
      // At the reset the host sends its continue line, then this.
      await env.sessions.send(s.id, { text: 'continue' });
      await env.sessions.resumeLimitPaused(s.id);
      for (let i = 0; i < 4; i++) { env.lastDriver().setStatus({ status: 'done', attention: 'done' }); await wait(); }
      expect(pausedMessages(env.sessions, s.id)).toEqual([]);
      const read = [...users(s.id), ...env.sessions.messages(s.id).messages.filter((m) => m.queued && !m.paused).map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''))];
      expect(read.filter((t) => t.endsWith('waiting'))).toEqual(['first waiting', 'second waiting']);
    });
  }

  it('the send at the reset owes one finish notice for the messages the person sent, however many went', async () => {
    const { s } = await atLimit(true, 'gemini');
    const owed: string[] = [];
    (env.sessions as unknown as { deps: { finish: { owe(id: string): void; forget(id: string): void } } }).deps.finish = { owe: (id) => { owed.push(id); }, forget: () => {} };
    await env.sessions.send(s.id, { text: 'continue' }); // the host's own line at the reset: owes nothing by itself
    expect(owed).toEqual([]);
    await env.sessions.resumeLimitPaused(s.id);
    expect(owed).toEqual([s.id]);
  });

  it('with continue-at-reset off they wait, with no time on the row', async () => {
    const { s } = await atLimit(false, 'gemini');
    const rows = env.sessions.messages(s.id).messages.filter((m) => m.paused);
    expect(rows.map((m) => m.paused)).toEqual([{ reason: SENDING.returned.limit }, { reason: SENDING.returned.limit }]);
    expect(users(s.id).some((t) => t.endsWith('waiting'))).toBe(false);
  });

  it('what a Stop paused is not sent at the reset', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'stopped one' });
    await env.sessions.interrupt(s.id);
    await env.sessions.resumeLimitPaused(s.id);
    expect(pausedMessages(env.sessions, s.id)[0]!.messages.map((m) => m.text)).toEqual(['stopped one']);
  });

  it('Resume from a window is the person\'s message: it owes a finish notice', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'later' });
    await env.sessions.interrupt(s.id);
    const row = pausedMessages(env.sessions, s.id)[0]!.messages[0]!;
    const owed: string[] = [];
    (env.sessions as unknown as { deps: { finish: { owe(id: string): void; forget(id: string): void } } }).deps.finish = { owe: (id) => { owed.push(id); }, forget: () => {} };
    env.sessions.expectPerson(s.id); // what the router does for a window's session.send
    await env.sessions.send(s.id, { text: 'later', clientId: row.clientId!, resume: true });
    expect(owed).toEqual([s.id]);
    expect(pausedMessages(env.sessions, s.id)).toEqual([]);
  });

  it('Remove can be undone, and a removed message is never sent by a window that still shows it', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    await env.sessions.send(s.id, { text: 'maybe' });
    await env.sessions.interrupt(s.id);
    const row = pausedMessages(env.sessions, s.id)[0]!.messages[0]!;
    expect(await env.sessions.cancelQueued(s.id, row.id)).toEqual({ cancelled: true });
    await env.sessions.send(s.id, { text: 'maybe', clientId: row.clientId!, resume: true });
    expect(users(s.id)).toEqual(['!hold build it']);
    expect(env.sessions.restorePaused(s.id, row.id)).toEqual({ restored: true });
    expect(pausedMessages(env.sessions, s.id)[0]!.messages).toEqual([row]);
  });
});
