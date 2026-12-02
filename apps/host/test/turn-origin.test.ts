import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

/** IDX-1587: a coordinator may hand a note on only in a turn the person started; the session service tells which. */
describe('who started a chat\'s turn', () => {
  it('a window\'s send is the person; any other send to an idle chat (a notice, a wake, another chat) is automatic', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'hello' });
    expect(env.sessions.turnByPerson(s.id)).toBe(true);
    await env.sessions.send(s.id, { text: 'Continue' });
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
  });
});
