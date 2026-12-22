import { SENDING } from '#config';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { takeReturned } from './hydrate';
import { applySessionEvents } from './reduce';
import { draftMemory } from './restoreMemory';
import { createIdxStore } from './store';

const working = () => createIdxStore('w1', {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
});
const setup = (status: 'working' | 'needs_you' | 'idle' = 'working') => {
  const store = createIdxStore('w1', { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) } });
  const host = createFakeHost();
  return { store, host, actions: createActions(host, store) };
};

describe('ticket 199: sending modes reach the host', () => {
  it("'now' mid-turn is one request with delivery 'now' (no interrupt)", async () => {
    const { host, actions } = setup('working');
    expect(await actions.send({ text: 'cut in', attachments: [], mode: 'now' })).toEqual({ sent: true });
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
    expect(host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'cut in', clientId: expect.any(String), attachments: [], delivery: 'now' });
  });
  it("'now' while a card waits (needs_you) is mid-turn too", async () => {
    const { host, actions } = setup('needs_you');
    await actions.send({ text: 'skip', attachments: [], mode: 'now' });
    expect(host.calls[0]!.params).toMatchObject({ delivery: 'now' });
  });
  it("'queue' while a card waits is a plain send; 'now' on an idle chat is a plain send", async () => {
    const a = setup('needs_you');
    await a.actions.send({ text: 'later', attachments: [], mode: 'queue' });
    expect(a.host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'later', clientId: expect.any(String), attachments: [] });
    const b = setup('idle');
    await b.actions.send({ text: 'hello', attachments: [], mode: 'now' });
    expect(b.host.calls[0]!.params).toEqual({ sessionId: 's1', text: 'hello', clientId: expect.any(String), attachments: [] });
  });
  it("'redirect' stops first, then sends with delivery 'redirect'", async () => {
    const { host, actions } = setup('working');
    await actions.send({ text: 'stop', attachments: [], mode: 'redirect' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.interrupt', 'session.send']);
    expect(host.calls[1]!.params).toMatchObject({ delivery: 'redirect' });
  });
  it('a refusal reports not-sent with the reason, so the composer gives the text back', async () => {
    const { host, actions } = setup('working');
    host.handlers['session.send'] = () => { throw new Error('the CLI refused it'); };
    expect(await actions.send({ text: 'x', attachments: [], mode: 'now' })).toMatchObject({ sent: false, error: 'the CLI refused it' });
  });
});

describe('ticket 199: "Seen" and returned messages', () => {
  it("remembers a queued message as seen when its un-queued copy arrives (not for ordinary messages)", () => {
    const s = working().getState();
    const q = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('x')], ts: 2, queued: true });
    const withQ = applySessionEvents(s, [{ sessionId: 's1', type: 'message', message: q }]);
    expect(withQ.seenMidTurn).toEqual({});
    const mid = { ...s, ...withQ };
    const delivered = applySessionEvents(mid, [{ sessionId: 's1', type: 'message', message: { ...q, queued: undefined } }]);
    expect(delivered.seenMidTurn).toEqual({ q1: true });
    const plain = applySessionEvents({ ...s, ...delivered }, [{ sessionId: 's1', type: 'message', message: makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('y')], ts: 5 }) }]);
    expect(plain.seenMidTurn).toEqual({ q1: true });
  });
  it('a message that never reached the agent goes back into its chat\'s message box, with the images as @paths, and is asked for once', async () => {
    const { store, host } = setup('idle');
    host.handlers['session.takeReturned'] = () => [{ sessionId: 's1', messages: [
      { id: 'm1', text: 'use staging', images: ['/tmp/a.png'], reason: SENDING.returned.exited },
      { id: 'm2', text: 'and keep logs', images: [], reason: SENDING.returned.exited },
    ] }];
    await takeReturned(host, store);
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'use staging\n@/tmp/a.png\n\nand keep logs' });
    // The host has forgotten them now, so they are also saved with that chat's draft (a chat that is not open still finds them).
    expect(draftMemory.get('s1')?.text).toBe('use staging\n@/tmp/a.png\n\nand keep logs');
    expect(host.calls).toContainEqual({ method: 'session.takeReturned', params: { keep: true } });
  });
  it('an unreachable host leaves the messages where they are (nothing thrown, nothing put)', async () => {
    const { store, host } = setup('idle');
    host.handlers['session.takeReturned'] = () => { throw new Error('offline'); };
    await takeReturned(host, store, 's1');
    expect(store.getState().composerPut).toBeNull();
  });
  it('does not drop a returned message that is only a substring of the draft', async () => {
    const { store, host } = setup('idle');
    store.setState({ composerDrafts: { s1: 'please check the logs' } });
    host.handlers['session.takeReturned'] = () => [{ sessionId: 's1', messages: [
      { id: 'm1', text: 'check', images: [], reason: SENDING.returned.exited },
    ] }];
    await takeReturned(host, store);
    expect(draftMemory.get('s1')?.text).toBe('check\nplease check the logs');
  });
  it('puts the active chat\'s returned text in the composer, and still saves every chat', async () => {
    const { store, host } = setup('idle');
    store.setState((s) => ({
      sessions: { ...s.sessions, s2: makeSession({ id: 's2', projectId: 'p2' }) },
    }));
    host.handlers['session.takeReturned'] = () => [
      { sessionId: 's1', messages: [{ id: 'm1', text: 'first chat', images: [], reason: 'left' }] },
      { sessionId: 's2', messages: [{ id: 'm2', text: 'second chat', images: [], reason: 'left' }] },
    ];
    await takeReturned(host, store);
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'first chat' });
    expect(draftMemory.get('s1')?.text).toBe('first chat');
    expect(draftMemory.get('s2')?.text).toBe('second chat');
  });
});
