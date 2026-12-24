import { SEND_LATENCY } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { addOutgoing, adoptFailedOutgoing, loadFailedOutgoing, moveOutgoing, patchOutgoing, removeOutgoing, saveFailedOutgoing, visibleOutgoing, type OutgoingMap, type Outgoing } from './outgoing';
import { createIdxStore } from './store';

const out = (o: Partial<Outgoing> = {}): Outgoing => ({ id: 'o1', text: 'hello', attachments: [], mode: 'send', at: 1_000_000, state: 'sending', cli: 'Claude', starting: false, ...o });
const user = (id: string, text: string, ts: number, extra = {}) => makeMessage({ id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts, ...extra });

describe('ticket 663: the window\'s own copy of a sent message', () => {
  it('add, patch, move and remove keep the other keys and copies', () => {
    let m = addOutgoing({}, 'p1', out());
    m = addOutgoing(m, 'p1', out({ id: 'o2', text: 'second' }));
    m = patchOutgoing(m, 'p1', 'o2', { state: 'failed', error: 'no' });
    expect(m['p1']!.map((o) => [o.id, o.state])).toEqual([['o1', 'sending'], ['o2', 'failed']]);
    m = moveOutgoing(m, 'p1', 's1', 'o1');
    expect(m['s1']!.map((o) => o.id)).toEqual(['o1']);
    expect(m['p1']!.map((o) => o.id)).toEqual(['o2']);
    m = removeOutgoing(m, 'p1', 'o2');
    expect(Object.keys(m)).toEqual(['s1']);
    expect(removeOutgoing(m, 'nope', 'x')).toBe(m);
  });

  it('a copy hides once the host row with its text arrives (a queued row counts); a failed copy never hides; one row answers one copy', () => {
    const list = [out(), out({ id: 'o2', text: 'hello' }), out({ id: 'o3', text: 'later', state: 'failed' })];
    expect(visibleOutgoing(list, []).map((o) => o.id)).toEqual(['o1', 'o2', 'o3']);
    const one = visibleOutgoing(list, [user('u1', 'hello', 1_000_050)]);
    expect(one.map((o) => o.id)).toEqual(['o2', 'o3']);
    const two = visibleOutgoing(list, [user('u1', 'hello', 1_000_050), user('u2', 'hello', 1_000_060, { queued: true })]);
    expect(two.map((o) => o.id)).toEqual(['o3']);
  });

  it('an old row with the same words is not the echo (sent again later)', () => {
    expect(visibleOutgoing([out()], [user('u0', 'hello', 1_000_000 - SEND_LATENCY.echoSkewMs - 1)]).map((o) => o.id)).toEqual(['o1']);
  });

  it('a longer row is not the same text; only trailing whitespace counts as the echo', () => {
    expect(visibleOutgoing([out({ text: 'hi' })], [user('u1', 'hi there', 1_000_050)]).map((o) => o.id)).toEqual(['o1']);
    expect(visibleOutgoing([out({ text: 'hi' })], [user('u1', 'hi\n', 1_000_050)]).map((o) => o.id)).toEqual([]);
    expect(visibleOutgoing([out({ text: 'hi' })], [user('u1', 'hi ', 1_000_050)]).map((o) => o.id)).toEqual([]);
  });
});

const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };

describe('ticket 663: Enter shows the bubble before the host answers', () => {
  const setup = (live: boolean) => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', kind: 'gemini' }) },
      live: live ? { s1: true } : {}, liveKnown: true,
    });
    const host = createFakeHost();
    return { store, host, actions: createActions(host, store) };
  };

  it('an Antigravity chat (a Gemini-kind chat on an Antigravity account) says Antigravity is starting, not Gemini', async () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, liveKnown: true, live: {},
      profiles: [makeProfile({ id: 'agy', provider: 'gemini', kind: 'antigravity-default' } as never)],
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', kind: 'gemini', profileId: 'agy' }) },
    });
    const host = createFakeHost();
    const gate = deferred<void>();
    host.handlers['session.send'] = () => gate.promise;
    const sending = createActions(host, store).send({ text: 'hi??', attachments: [], mode: 'send' });
    expect(store.getState().outgoing['s1']![0]).toMatchObject({ starting: true, cli: 'Antigravity' });
    gate.resolve();
    await sending;
  });

  it('the copy is in the store synchronously, says the CLI starts when its process is not running, and goes once the host took it', async () => {
    const { store, host, actions } = setup(false);
    const gate = deferred<void>();
    host.handlers['session.send'] = () => gate.promise;
    const sending = actions.send({ text: 'hi there', attachments: [], mode: 'send' });
    const now = store.getState().outgoing['s1'];
    expect(now).toHaveLength(1);
    expect(now![0]).toMatchObject({ text: 'hi there', state: 'sending', starting: true, cli: 'Gemini' });
    gate.resolve();
    expect(await sending).toMatchObject({ sent: true });
    expect(store.getState().outgoing['s1']).toBeUndefined();
  });

  it('a running chat is "Sending", not "Starting"', () => {
    const { store, host, actions } = setup(true);
    host.handlers['session.send'] = () => new Promise(() => undefined);
    void actions.send({ text: 'x', attachments: [], mode: 'send' });
    expect(store.getState().outgoing['s1']![0]!.starting).toBe(false);
  });

  it('a refused send keeps the bubble (failed, with the reason) and tells the composer it is kept; Retry sends it again', async () => {
    const { store, host, actions } = setup(true);
    host.handlers['session.send'] = () => { throw new Error('Session is archived'); };
    const r = await actions.send({ text: 'keep me', attachments: [{ path: '/tmp/a.png', kind: 'image' }], mode: 'send' });
    expect(r).toMatchObject({ sent: false, kept: true, error: 'Session is archived' });
    const [o] = store.getState().outgoing['s1']!;
    expect(o).toMatchObject({ state: 'failed', error: 'Session is archived', text: 'keep me' });
    host.handlers['session.send'] = () => undefined;
    expect(await actions.retryOutgoing('s1', o!.id)).toMatchObject({ sent: true });
    expect(store.getState().outgoing['s1']).toBeUndefined();
    expect(host.calls.filter((c) => c.method === 'session.send').at(-1)!.params).toEqual({ sessionId: 's1', text: 'keep me', clientId: expect.any(String), attachments: [{ path: '/tmp/a.png', kind: 'image' }] });
  });

  it('Edit puts the text and the files back in the message box and drops the bubble', async () => {
    const { store, host, actions } = setup(true);
    host.handlers['session.send'] = () => { throw new Error('no'); };
    await actions.send({ text: 'fix me', attachments: [{ path: '/tmp/b.png', kind: 'image' }], mode: 'send' });
    const [o] = store.getState().outgoing['s1']!;
    actions.editOutgoing('s1', o!.id);
    const s = store.getState();
    expect(s.outgoing['s1']).toBeUndefined();
    expect(s.composerPut).toMatchObject({ key: 's1', text: 'fix me' });
    expect(s.composerAttach).toMatchObject({ paths: ['/tmp/b.png'] });
  });
});

describe('ticket 663: a New chat\'s first send', () => {
  const setup = () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: null }, view: 'chat',
      profiles: [makeProfile({ id: 'personal', provider: 'claude' })],
      draft: { ...createIdxStore('w0').getState().draft, profileId: 'personal', mode: 'ask' },
    });
    const host = createFakeHost();
    return { store, host, actions: createActions(host, store) };
  };

  it('the bubble shows under the draft at once, moves to the new chat, and a second Enter meanwhile joins that chat (one session.create)', async () => {
    const { store, host, actions } = setup();
    const gate = deferred<ReturnType<typeof makeSession>>();
    host.handlers['session.create'] = () => gate.promise;
    host.handlers['session.send'] = () => undefined;
    const first = actions.send({ text: 'one', attachments: [], mode: 'send' });
    expect(store.getState().outgoing['p1']).toMatchObject([{ text: 'one', starting: true, cli: 'Claude' }]);
    const second = actions.send({ text: 'two', attachments: [], mode: 'send' });
    expect(store.getState().outgoing['p1']!.map((o) => o.text)).toEqual(['one', 'two']);
    gate.resolve(makeSession({ id: 'new1', projectId: 'p1', status: 'idle' }));
    expect(await first).toMatchObject({ sent: true });
    expect(await second).toMatchObject({ sent: true });
    expect(host.calls.filter((c) => c.method === 'session.create')).toHaveLength(1);
    expect(host.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { sessionId: string; text: string }))).toEqual([
      expect.objectContaining({ sessionId: 'new1', text: 'one' }), expect.objectContaining({ sessionId: 'new1', text: 'two' }),
    ]);
    expect(store.getState().outgoing['p1']).toBeUndefined();
    expect(store.getState().outgoing['new1']).toBeUndefined();
  });

  it('a chat that could not be created keeps the bubble under the draft, failed; Retry creates it then', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.create'] = () => { throw new Error('Claude Code is not installed'); };
    const r = await actions.send({ text: 'start', attachments: [], mode: 'send' });
    expect(r).toMatchObject({ sent: false, kept: true });
    const [o] = store.getState().outgoing['p1']!;
    expect(o!.state).toBe('failed');
    host.handlers['session.create'] = () => makeSession({ id: 'new2', projectId: 'p1', status: 'idle' });
    host.handlers['session.send'] = () => undefined;
    expect(await actions.retryOutgoing('p1', o!.id)).toMatchObject({ sent: true });
    expect(store.getState().outgoing['p1']).toBeUndefined();
    expect(store.getState().activeSessionByProject['p1']).toBe('new2');
  });

  // IDX-1182: the chat view centres the box whenever the chat in front has no bubble; a state with the new chat selected while its
  // bubble still sat under the draft's key re-centred it for a frame and the box docked twice.
  it('the draft becomes the chat in one update: no state has the new chat in front while its bubble is still under the draft', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.create'] = () => makeSession({ id: 'new1', projectId: 'p1', status: 'idle' });
    host.handlers['session.send'] = () => undefined;
    const seen: string[] = [];
    const off = store.subscribe((s) => {
      if (s.activeSessionByProject['p1'] === 'new1') seen.push(`${s.outgoing['p1']?.length ?? 0}/${s.draftBecame?.from}>${s.draftBecame?.to}`);
    });
    expect(await actions.send({ text: 'one', attachments: [], mode: 'send' })).toMatchObject({ sent: true });
    off();
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(['0/p1>new1']));
  });

  it('from Home: the new sandbox comes in front with its chat selected and the bubble moved, all in the same update', async () => {
    const store = createIdxStore('w1', {
      activeProjectId: null, view: 'chat', profiles: [makeProfile({ id: 'personal', provider: 'claude' })],
      draft: { ...createIdxStore('w0').getState().draft, profileId: 'personal', mode: 'ask' },
    });
    const host = createFakeHost();
    const actions = createActions(host, store);
    host.handlers['session.quickStart'] = () => ({ project: makeProject({ id: 'q1', path: '/tmp/q1', name: 'q1' }), session: makeSession({ id: 'new1', projectId: 'q1', status: 'idle' }) });
    host.handlers['project.open'] = () => makeProject({ id: 'q1', path: '/tmp/q1', name: 'q1' });
    host.handlers['session.send'] = () => undefined;
    const seen: string[] = [];
    const off = store.subscribe((s) => { if (s.activeProjectId === 'q1') seen.push(`${s.activeSessionByProject['q1']}/${s.outgoing['']?.length ?? 0}`); });
    expect(await actions.send({ text: 'hello', attachments: [], mode: 'send' })).toMatchObject({ sent: true });
    off();
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(['new1/0']));
  });
});

describe('ticket 777: a later message retries the failed one first', () => {
  const setup = () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', kind: 'gemini' }) },
      live: { s1: true }, liveKnown: true,
    });
    const host = createFakeHost();
    return { store, host, actions: createActions(host, store) };
  };
  const texts = (host: ReturnType<typeof createFakeHost>) => host.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { text: string }).text);

  it('a new message waits, the failed one is tried once, and a second failure sends neither again', async () => {
    const { store, host, actions } = setup();
    let n = 0;
    host.handlers['session.send'] = () => { n += 1; if (n === 1 || n === 2) throw new Error('connection lost'); };
    await actions.send({ text: 'first', attachments: [], mode: 'send' });
    const again = await actions.send({ text: 'second', attachments: [], mode: 'send' });
    expect(again).toMatchObject({ sent: false, kept: true });
    expect(texts(host)).toEqual(['first', 'first']);
    expect(store.getState().outgoing['s1']!.map((o) => [o.text, o.state])).toEqual([['first', 'failed'], ['second', 'failed']]);
    await actions.send({ text: 'third', attachments: [], mode: 'send' });
    expect(texts(host)).toEqual(['first', 'first']);
    expect(store.getState().outgoing['s1']!.map((o) => o.text)).toEqual(['first', 'second', 'third']);
    expect(store.getState().outgoing['s1']!.every((o) => o.state === 'failed')).toBe(true);
  });

  it('when that one retry works, the new message goes after it, each once', async () => {
    const { store, host, actions } = setup();
    let n = 0;
    host.handlers['session.send'] = () => { n += 1; if (n === 1) throw new Error('blip'); };
    await actions.send({ text: 'first', attachments: [], mode: 'send' });
    expect(await actions.send({ text: 'second', attachments: [], mode: 'send' })).toMatchObject({ sent: true });
    expect(texts(host)).toEqual(['first', 'first', 'second']);
    expect(store.getState().outgoing['s1']).toBeUndefined();
  });

  it('ticket 1913: words that did not go hours ago stay Not sent: a new message never sends them and never waits for them', async () => {
    const { store, host, actions } = setup();
    const old: Outgoing = { id: 'old', text: 'yesterday', attachments: [], mode: 'send', at: Date.now() - SEND_LATENCY.resendAheadMs - 1, state: 'failed', cli: 'Gemini', starting: false, tried: true };
    store.setState({ outgoing: { s1: [old] } });
    expect(await actions.send({ text: 'today', attachments: [], mode: 'send' })).toMatchObject({ sent: true });
    expect(texts(host)).toEqual(['today']);
    expect(store.getState().outgoing['s1']).toMatchObject([{ id: 'old', state: 'failed' }]);
  });

  it('Retry on the oldest sends every failed copy in order, and stops without dropping the rest', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.send'] = () => { throw new Error('down'); };
    await actions.send({ text: 'first', attachments: [], mode: 'send' });
    await actions.send({ text: 'second', attachments: [], mode: 'send' });
    const order: string[] = [];
    let n = 0;
    host.handlers['session.send'] = (params) => {
      n += 1;
      const text = (params as { text: string }).text;
      if (n === 2) throw new Error('down again');
      order.push(text);
    };
    const oldest = store.getState().outgoing['s1']![0]!.id;
    expect(await actions.retryOutgoing('s1', oldest)).toMatchObject({ sent: false, kept: true });
    expect(order).toEqual(['first']);
    expect(store.getState().outgoing['s1']!.map((o) => o.text)).toEqual(['second']);
    host.handlers['session.send'] = (params) => { order.push((params as { text: string }).text); };
    expect(await actions.retryOutgoing('s1', store.getState().outgoing['s1']![0]!.id)).toMatchObject({ sent: true });
    expect(order).toEqual(['first', 'second']);
    expect(store.getState().outgoing['s1']).toBeUndefined();
  });
});

describe('ticket 663: a bubble that did not go survives a reload', () => {
  it('failed bubbles are saved per window and come back in a new store; sending ones are not saved', async () => {
    const store = createIdxStore('w9', { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } });
    const host = createFakeHost();
    host.handlers['session.send'] = () => { throw new Error('offline'); };
    const actions = createActions(host, store);
    await actions.send({ text: 'do not lose me', attachments: [], mode: 'send' });
    expect(loadFailedOutgoing('w9')['s1']).toMatchObject([{ text: 'do not lose me', state: 'failed' }]);
    const again = createIdxStore('w9');
    createActions(createFakeHost(), again);
    expect(again.getState().outgoing['s1']).toMatchObject([{ text: 'do not lose me', state: 'failed' }]);
    expect(loadFailedOutgoing('other')).toEqual({});
    actions.editOutgoing('s1', store.getState().outgoing['s1']![0]!.id);
    expect(loadFailedOutgoing('w9')).toEqual({});
  });
});

describe('ticket 1891: messages not sent are taken over from a window that is gone', () => {
  const b = (id: string, at: number): Outgoing => ({ id, text: `text ${id}`, attachments: [], mode: 'send', at, state: 'failed', cli: 'Claude', starting: false });
  const locks = (...open: string[]) => ({ request: async () => undefined, query: async () => ({ held: open.map((w) => ({ name: `idx.outgoing.failed.${w}` })) }) });
  const run = async (open: string[], stores = true) => {
    let got: OutgoingMap = {};
    const n = await adoptFailedOutgoing('new', (found) => { got = found; if (stores) saveFailedOutgoing('new', found); }, locks(...open));
    return { n, got };
  };
  beforeEach(() => { localStorage.clear(); });

  it('takes the lists of closed windows in time order, once', async () => {
    saveFailedOutgoing('old1', { s1: [b('c', 3), b('a', 1)] });
    saveFailedOutgoing('old2', { s1: [b('b', 2), b('a', 1)], s2: [b('d', 4)] });
    const first = await run(['new']);
    expect(first.n).toBe(4);
    expect(first.got.s1?.map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(loadFailedOutgoing('old1')).toEqual({});
    expect(loadFailedOutgoing('new').s2?.[0]?.text).toBe('text d');
    expect((await run(['new'])).n).toBe(0);
  });

  it('never touches an open window, and does nothing when it is not sure', async () => {
    saveFailedOutgoing('open', { s1: [b('a', 1)] });
    expect((await run(['new', 'open'])).n).toBe(0);
    expect((await run([])).n).toBe(0);
    expect(await adoptFailedOutgoing('new', () => { throw new Error('not called'); }, null)).toBe(0);
    expect(loadFailedOutgoing('open').s1).toHaveLength(1);
  });

  it('keeps the old list when the new one could not be stored', async () => {
    saveFailedOutgoing('old', { s1: [b('a', 1)] });
    expect((await run(['new'], false)).n).toBe(0);
    expect(loadFailedOutgoing('old').s1).toHaveLength(1);
  });
});
