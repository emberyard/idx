import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { visibleOutgoing, type Outgoing } from './outgoing';
import { resetRestoreMemoryForTests } from './restoreMemory';
import { createIdxStore } from './store';

const setup = () => {
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
    live: { s1: true }, liveKnown: true,
  });
  const host = createFakeHost();
  return { store, host, actions: createActions(host, store) };
};
const sends = (host: ReturnType<typeof createFakeHost>) => host.calls.filter((c) => c.method === 'session.send').map((c) => c.params as { clientId?: string });

describe('ticket 1874: one identity per message', () => {
  beforeEach(() => resetRestoreMemoryForTests());

  it('two identical texts sent fast: each row takes away its own bubble, whichever arrives first', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.send'] = () => new Promise(() => undefined);
    void actions.send({ text: 'go', attachments: [], mode: 'send' });
    void actions.send({ text: 'go', attachments: [], mode: 'send' });
    const bubbles = store.getState().outgoing['s1'] as Outgoing[];
    const ids = sends(host).map((p) => p.clientId);
    expect(new Set(ids).size).toBe(2);
    expect(bubbles.map((b) => b.id)).toEqual(ids);
    const second = makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: Date.now(), clientId: ids[1] });
    expect(visibleOutgoing(bubbles, [second]).map((b) => b.id)).toEqual([ids[0]]);
  });

  it('a retry after a dropped connection is the same message: same clientId', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.send'] = () => { throw new Error('connection closed'); };
    await actions.send({ text: 'once', attachments: [], mode: 'send' });
    const [bubble] = store.getState().outgoing['s1']!;
    host.handlers['session.send'] = () => undefined;
    await actions.retryOutgoing('s1', bubble!.id);
    const ids = sends(host).map((p) => p.clientId);
    expect(ids.length).toBeGreaterThan(1);
    expect(new Set(ids)).toEqual(new Set([bubble!.id]));
  });

});
