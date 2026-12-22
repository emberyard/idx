import { afterEach, describe, expect, it } from 'vitest';
import { SENDING } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const users = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user').map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));

describe('ticket 1869 a shown message the agent never took', () => {
  it('leaves the chat and is handed back to the message box once', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const driver = env.lastDriver();
    driver.events.emit('message', { id: 'late', sessionId: s.id, role: 'user', ts: Date.now(), parts: [{ type: 'text', text: 'never mind' }] });
    expect(users(s.id)).toContain('never mind');
    driver.events.emit('messageReturned', { id: 'late', text: 'never mind', images: [] });
    expect(users(s.id)).not.toContain('never mind');
    expect(env.eventsOf('session.event').some((e) => e.event.type === 'message_removed' && e.event.messageId === 'late')).toBe(true);
    expect(env.sessions.takeReturned(s.id)[0]!.messages).toEqual([{ id: 'late', text: 'never mind', images: [], reason: SENDING.returned.stopped }]);
  });
});
