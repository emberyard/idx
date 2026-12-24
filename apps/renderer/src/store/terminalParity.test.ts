import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../chat/timeline';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { useClaudeDefaults } from './claudeDefaults';
import { syncClaudeDefaults } from './hydrate';
import { modeForProject, modeFromClaudeSettings } from './modes';
import { applySessionEvent, applySessionEvents, upsertMessage } from './reduce';
import { createIdxStore } from './store';
import { draftMemory } from './restoreMemory';

const defaults = (permissionMode: 'ask' | 'plan' | 'auto' | 'bypass' | null, remoteControlAtStartup = false) =>
  ({ permissionMode, remoteControlAtStartup, showThinkingSummaries: true });

describe('ticket 63: queued messages in the store', () => {
  it('a delivered message (same id, no queued flag) replaces the queued copy: never a duplicate', () => {
    const q = makeMessage({ id: 'q1', role: 'user', parts: [textPart('also this')], ts: 5, queued: true });
    const a = makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('working')], ts: 6 });
    let list = upsertMessage([], q);
    list = upsertMessage(list, a);
    list = upsertMessage(list, { ...q, queued: undefined, ts: 7 });
    expect(list.map((m) => m.id)).toEqual(['a1', 'q1']);
    expect(list.filter((m) => m.id === 'q1')).toHaveLength(1);
    expect(list.at(-1)?.queued).toBeUndefined();
  });
  it("'message_removed' drops the message; an unknown id changes nothing", () => {
    const s = createIdxStore('w1', { messages: { s1: [makeMessage({ id: 'q1', role: 'user', parts: [textPart('x')], queued: true })] } }).getState();
    expect(applySessionEvent(s, { sessionId: 's1', type: 'message_removed', messageId: 'nope' })).toEqual({});
    expect(applySessionEvent(s, { sessionId: 's1', type: 'message_removed', messageId: 'q1' }).messages?.s1).toEqual([]);
  });
  it("'phone' events land in the store (batched too)", () => {
    const s = createIdxStore('w1').getState();
    const next = applySessionEvents(s, [{ sessionId: 's1', type: 'phone', phone: { status: 'on', url: 'https://claude.ai/code/x' } }]);
    expect(next.phone?.s1).toEqual({ status: 'on', url: 'https://claude.ai/code/x' });
  });
});

describe('ticket 63: timeline', () => {
  it('queued bubbles stay at the bottom while the running turn keeps adding rows, and never start a turn', () => {
    const msgs = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('first')], ts: 1 }),
      makeMessage({ id: 'q1', role: 'user', parts: [textPart('also')], ts: 2, queued: true }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }, textPart('done reading')], ts: 3 }),
    ];
    const items = buildTimeline(msgs, true);
    expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text', 'user']);
    const last = items.at(-1);
    expect(last).toMatchObject({ kind: 'user', id: 'q1', queued: true, text: 'also' });
    // The running turn is still the live one (the queued prompt did not open a new turn).
    expect(items.find((i) => i.kind === 'work')).toMatchObject({ live: true });
  });
  it('a system message with a synced part is one divider row (with its count), not a bubble', () => {
    const msgs = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('hi')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('hello')], ts: 2 }),
      makeMessage({ id: 'sy', role: 'system', parts: [{ type: 'synced', source: 'terminal', count: 3 }], ts: 3 }),
      makeMessage({ id: 'u2', role: 'user', parts: [textPart('from the terminal')], ts: 4 }),
    ];
    expect(buildTimeline(msgs, false).map((i) => i.kind)).toEqual(['user', 'text', 'synced', 'user']);
    expect(buildTimeline(msgs, false)[2]).toEqual({ kind: 'synced', id: 'sy', count: 3 });
  });
  it('an empty thinking part renders nothing (no work row); a summary is a Thinking step', () => {
    const empty = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('hi')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'thinking', text: '' }, textPart('hello')], ts: 2 }),
    ];
    expect(buildTimeline(empty, false).map((i) => i.kind)).toEqual(['user', 'text']);
    const summary = [empty[0]!, makeMessage({ id: 'a2', role: 'assistant', parts: [{ type: 'thinking', text: 'Weighing options' }, textPart('hello')], ts: 2 })];
    const work = buildTimeline(summary, false).find((i) => i.kind === 'work');
    expect(work?.kind === 'work' && work.entries).toEqual([{ kind: 'thinking', text: 'Weighing options' }]);
  });
  it('streaming thinking deltas build a thinking part with their text', () => {
    let s = createIdxStore('w1').getState();
    s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'delta', messageId: 'a1', kind: 'thinking', text: 'Weigh' }) };
    s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'delta', messageId: 'a1', kind: 'thinking', text: 'ing' }) };
    expect(s.messages.s1?.[0]?.parts).toEqual([{ type: 'thinking', text: 'Weighing' }]);
  });
});

describe("ticket 63: new chats start in Claude Code's default mode", () => {
  it("ticket 330: the project's own remembered mode wins over claude.defaults, which wins over the last mode used elsewhere; Always use Bypass wins over all", () => {
    usePrefs.getState().update({ modeByProject: { p1: 'plan' }, lastMode: null });
    expect(modeForProject('p1')).toBe('plan');
    useClaudeDefaults.setState({ defaults: defaults('auto') });
    expect(modeForProject('p1')).toBe('plan');
    expect(modeForProject('p2')).toBe('auto');
    usePrefs.getState().update({ lastMode: 'accept-edits' }); // ticket 1720: the mode last used anywhere wins over both
    expect(modeForProject('p1')).toBe('accept-edits');
    usePrefs.getState().update({ lastMode: null });
    expect(modeFromClaudeSettings()).toBe('auto');
    usePrefs.getState().update({ alwaysBypass: true });
    expect(modeForProject('p1')).toBe('bypass');
    expect(modeFromClaudeSettings()).toBeNull();
  });
  it('null permissionMode keeps the old order', () => {
    usePrefs.getState().update({ lastMode: 'plan' });
    useClaudeDefaults.setState({ defaults: defaults(null) });
    expect(modeForProject(null)).toBe('plan');
  });
  it('syncing the defaults updates a composer that has no chat yet, and the quick start uses that mode', async () => {
    const store = createIdxStore('w1', { activeProjectId: null, draft: { model: null, mode: 'ask', profileId: 'personal' } });
    const host = createFakeHost({ 'claude.defaults': () => defaults('plan') });
    await syncClaudeDefaults(host, store);
    expect(store.getState().draft.mode).toBe('plan');
    host.handlers['session.quickStart'] = () => ({ project: makeProject({ id: 'c1' }), session: makeSession({ id: 'sq', projectId: 'c1' }) });
    const actions = createActions(host, store);
    await actions.newChat('hello');
    expect(host.calls.find((c) => c.method === 'session.quickStart')?.params).toMatchObject({ permissionMode: 'plan' });
    actions.dispose();
  });
  it('a chat already in front keeps its own mode when the defaults change', async () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
      draft: { model: null, mode: 'ask', profileId: 'personal' },
    });
    await syncClaudeDefaults(createFakeHost({ 'claude.defaults': () => defaults('auto') }), store);
    expect(store.getState().draft.mode).toBe('ask');
  });
});

describe('ticket 63: actions', () => {
  const setup = () => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
      messages: { s1: [makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('also check tests')], queued: true })] },
      boot: { status: 'ready', error: null },
    });
    const host = createFakeHost();
    return { store, host, actions: createActions(host, store) };
  };
  it('Edit withdraws the queued message, drops its bubble and puts its text in that chat composer', async () => {
    const { store, host, actions } = setup();
    expect(await actions.withdrawQueued('s1', 'q1', true)).toBe(true);
    expect(host.calls).toEqual([{ method: 'session.cancelQueued', params: { sessionId: 's1', messageId: 'q1' } }]);
    expect(store.getState().messages.s1).toEqual([]);
    expect(draftMemory.get('s1')?.text).toBe('also check tests');
  });
  it('IDX-1606: Edit puts the pictures back too, after what is typed, and the queue no longer holds it', async () => {
    const { store, host, actions } = setup();
    store.setState((s) => ({ messages: { ...s.messages, s1: [makeMessage({ id: 'q2', sessionId: 's1', role: 'user', parts: [textPart('look at these'), { type: 'image', path: '/app/a.png' }, { type: 'image', path: '/app/b.png' }], queued: true })] } }));
    expect(await actions.withdrawQueued('s1', 'q2', true)).toBe(true);
    const s = store.getState();
    expect(s.messages.s1).toEqual([]);
    expect(draftMemory.get('s1')?.text).toBe('look at these');
    expect(draftMemory.get('s1')?.attachments.map((a) => (a.kind === 'text' ? '' : a.path))).toEqual(['/app/a.png', '/app/b.png']);
    // The agent never receives it: only the cancel call went out, no send.
    expect(host.calls.map((c) => c.method)).toEqual(['session.cancelQueued']);
  });
  it('IDX-1606: a message of pictures only is not lost on Edit', async () => {
    const { store, actions } = setup();
    store.setState((s) => ({ messages: { ...s.messages, s1: [makeMessage({ id: 'q3', sessionId: 's1', role: 'user', parts: [{ type: 'image', path: '/app/c.png' }], queued: true })] } }));
    expect(await actions.withdrawQueued('s1', 'q3', true)).toBe(true);
    expect(draftMemory.get('s1')?.attachments.map((a) => (a.kind === 'text' ? '' : a.path))).toEqual(['/app/c.png']);
  });
  it('IDX-1606: a message this window cannot read back stays queued (nothing is cancelled)', async () => {
    const { store, host, actions } = setup();
    store.setState((s) => ({ messages: { ...s.messages, s1: [makeMessage({ id: 'q4', sessionId: 's1', role: 'user', parts: [], queued: true })] } }));
    expect(await actions.withdrawQueued('s1', 'q4', true)).toBe(false);
    expect(host.calls).toEqual([]);
    expect(store.getState().messages.s1).toHaveLength(1);
  });
  it('already delivered (cancelled: false): the bubble stays (the delivered copy replaces it) and nothing goes back', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.cancelQueued'] = () => ({ cancelled: false });
    expect(await actions.withdrawQueued('s1', 'q1', true)).toBe(false);
    expect(store.getState().messages.s1).toHaveLength(1);
    expect(store.getState().composerPut).toBeNull();
  });
  it('openTerminalChat: imports one IDX does not hold yet, then opens it; one it holds opens directly', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.importTerminal'] = (p) => makeSession({ id: 'imp', projectId: p.projectId, providerSessionId: p.providerSessionId });
    await actions.openTerminalChat({ providerSessionId: 'prov-9', title: 'Fix CI', lastModified: 1, projectId: 'p1' });
    expect(host.calls).toContainEqual({ method: 'session.importTerminal', params: { projectId: 'p1', providerSessionId: 'prov-9', permissionMode: expect.any(String) } });
    expect(store.getState().sessions.imp).toBeDefined();
    expect(store.getState().activeSessionByProject.p1).toBe('imp');
    host.calls.length = 0;
    await actions.openTerminalChat({ providerSessionId: 'prov-1', title: 'Old', lastModified: 1, projectId: 'p1', sessionId: 's1' });
    expect(host.calls.some((c) => c.method === 'session.importTerminal')).toBe(false);
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
  });
  it('setPhoneAccess stores the state the host reports', async () => {
    const { store, host, actions } = setup();
    host.handlers['session.setPhoneAccess'] = () => ({ status: 'connecting' });
    await actions.setPhoneAccess('s1', true);
    expect(host.calls.at(-1)).toEqual({ method: 'session.setPhoneAccess', params: { sessionId: 's1', enabled: true } });
    expect(store.getState().phone.s1).toEqual({ status: 'connecting' });
  });
});
