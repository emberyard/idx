import { SENDING } from '@idx/protocol/config';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, pausedMessages, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe("ticket 1995: what was queued says who stopped the chat's program", () => {
  const stopWithQueued = async (byOtherChat: boolean) => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const caller = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'then this' });
    await env.sessions.release(s.id, { force: true, ...(byOtherChat ? { byChat: caller.id } : {}) });
    const [paused] = pausedMessages(env.sessions, s.id);
    expect(paused!.messages.map((m) => m.text)).toEqual(['then this']);
    return { reason: paused!.messages[0]!.reason, name: env.sessions.get(caller.id).title ?? caller.id };
  };
  it('another chat: it is named', async () => {
    const r = await stopWithQueued(true);
    expect(r.reason).toBe(SENDING.returned.stoppedByChat(r.name));
  });
  it('the person: the usual words', async () => {
    expect((await stopWithQueued(false)).reason).toBe(SENDING.returned.stopped);
  });
});
