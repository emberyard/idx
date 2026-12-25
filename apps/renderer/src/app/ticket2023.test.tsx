import { waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { draftMemory } from '../store/restoreMemory';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeSession } from '../test/fixtures';
import { engineBack, useEngine } from './engine';

/** ticket 2023: what waits for a silent background service is released once, and only when it answers. */
describe('waiting for the background service', () => {
  it('resolves at once when it answers', async () => {
    useEngine.setState({ down: null });
    await engineBack();
  });
  it('holds while silent or reconnecting, then releases once', async () => {
    useEngine.setState({ down: 'silent' });
    const sent = vi.fn();
    void engineBack().then(sent);
    useEngine.setState({ down: 'closed' });
    await Promise.resolve();
    expect(sent).not.toHaveBeenCalled();
    useEngine.setState({ down: null });
    useEngine.setState({ down: 'silent' });
    useEngine.setState({ down: null });
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('taking a waiting message back', () => {
  it('a new chat\'s first message taken back while the chat is being made is never sent', async () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: null }, view: 'chat', profiles: [makeProfile({ id: 'personal', provider: 'claude' })],
      draft: { ...createIdxStore('w0').getState().draft, profileId: 'personal', mode: 'ask' },
    });
    const host = createFakeHost();
    const actions = createActions(host, store);
    let made!: (s: ReturnType<typeof makeSession>) => void;
    host.handlers['session.create'] = () => new Promise((resolve) => { made = resolve; });
    const going = actions.send({ text: 'once', attachments: [], mode: 'send' });
    const [o] = store.getState().outgoing['p1']!;
    expect(o!.handed).toBeFalsy();
    actions.editOutgoing('p1', o!.id);
    made(makeSession({ id: 'new1', projectId: 'p1', status: 'idle' }));
    expect(await going).toMatchObject({ sent: false, kept: true });
    expect(host.calls.filter((c) => c.method === 'session.send')).toEqual([]);
    expect(draftMemory.get('new1')?.text ?? draftMemory.get('p1')?.text).toBe('once');
  });
  it('a message already handed over is marked so, and a Retry starts unmarked', async () => {
    useEngine.setState({ down: null });
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, live: { s1: true }, liveKnown: true,
    });
    const host = createFakeHost();
    const actions = createActions(host, store);
    host.handlers['session.send'] = () => { throw new Error('no'); };
    await actions.send({ text: 'x', attachments: [], mode: 'send' });
    const [o] = store.getState().outgoing['s1']!;
    expect(o!.handed).toBe(true);
    useEngine.setState({ down: 'silent' });
    void actions.retryOutgoing('s1', o!.id);
    expect(store.getState().outgoing['s1']![0]).toMatchObject({ state: 'sending', handed: false });
    useEngine.setState({ down: null });
  });
});
