import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-1870: a reloaded or second window reads the chat mid-turn and must get what is being written, not only the person's row.
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

async function started() {
  env = makeSessionEnv();
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  const d = env.lastDriver();
  d.setStatus({ status: 'working' });
  d.events.emit('message', { id: 'u1', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'run it' }], ts: 999 });
  env.events.length = 0;
  return { s, d };
}
const page = (id: string, live = true) => env.sessions.messages(id, { live }).messages;
const step = (id: string) => ({ id: 'a1', sessionId: id, role: 'assistant' as const, parts: [{ type: 'tool_use' as const, id: 't1', name: 'Bash', input: { command: 'sleep 600' } }], ts: 1002, partial: true });

describe('session.messages mid-turn', () => {
  it('includes the running step, marked partial, and not after the turn', async () => {
    const { s, d } = await started();
    d.events.emit('message', step(s.id));
    expect(page(s.id).map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(page(s.id)[1]).toMatchObject({ partial: true, parts: [{ type: 'tool_use', id: 't1' }] });
    expect(page(s.id, false).map((m) => m.id)).toEqual(['u1']); // the host's own readers see stored rows only
    d.setStatus({ status: 'idle' });
    expect(page(s.id).map((m) => m.id)).toEqual(['u1']);
  });

  it('holds streamed text, sends the held deltas before the reply, and drops the row once it is stored', async () => {
    const { s, d } = await started();
    d.events.emit('delta', { messageId: 'a1', kind: 'text', text: 'Hel' });
    d.events.emit('delta', { messageId: 'a1', kind: 'text', text: 'lo' });
    expect(page(s.id)[1]).toMatchObject({ id: 'a1', partial: true, parts: [{ type: 'text', text: 'Hello' }] });
    expect(env.eventsOf('session.event').map((e) => e.event.type)).toEqual(['delta']);
    d.events.emit('message', { id: 'a1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }], ts: 1002 });
    expect(page(s.id).filter((m) => m.id === 'a1')).toEqual([{ id: 'a1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }], ts: 1002 }]);
  });

  it('keeps it while a permission waits and drops it when removed or the chat stops', async () => {
    const { s, d } = await started();
    d.events.emit('message', step(s.id));
    d.requestPermission({ id: 'p1', tool: 'Bash', input: {} });
    expect(page(s.id).map((m) => m.id)).toEqual(['u1', 'a1']);
    d.events.emit('messageRemoved', { id: 'a1' });
    expect(page(s.id).map((m) => m.id)).toEqual(['u1']);
    d.events.emit('message', step(s.id));
    await env.sessions.archive(s.id);
    expect(page(s.id).map((m) => m.id)).not.toContain('a1');
  });

  it('an older partial never becomes the paging cursor of a full page', async () => {
    const { s, d } = await started();
    d.events.emit('message', step(s.id));
    for (const n of [1, 2, 3]) d.events.emit('message', { id: `sub${n}`, sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'x' }], ts: 1010 + n, parentToolUseId: 't1' });
    expect(env.sessions.messages(s.id, { live: true, limit: 2 }).messages.map((m) => m.id)).toEqual(['sub2', 'a1', 'sub3']);
  });
});
