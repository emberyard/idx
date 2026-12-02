import { MASTER_CHAT } from '@idx/protocol/config-master';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatRefLink } from '../chat/ChatRefLink';
import { SessionHeader } from '../chat/SessionHeader';
import { mockMatchMedia } from '../test/media';
import { ThisProject } from '../sidebar/ThisProject';
import { setWorkerLinks, resetNest } from '../sidebar/nest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { MasterChatContext } from './MasterChatContext';
import { MasterRow } from './MasterRow';
import { MasterWorkPanel } from './MasterWorkPanel';
import { masterIdOf } from './masterId';
import { useMasterCrumb } from './useMaster';
import type { WorkRow } from '../host/rpc';

const P = 'p1';
const lab = (on: boolean) => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] });
const project = makeProject({ id: P, name: 'site', kind: 'repo', path: '/code/site' });
const master = makeSession({ id: 'm1', projectId: P, title: 'first words', role: 'master', providerSessionId: 'prov-m1' });
const state = (sessions: Record<string, ReturnType<typeof makeSession>> = {}) => ({ activeProjectId: P, windowProjectIds: [P], projects: { [P]: project }, sessions, sessionsLoad: { [P]: { status: 'ready' as const, error: null } }, recentLoad: { status: 'ready' as const, error: null } });
const row = (o: Partial<WorkRow> & Pick<WorkRow, 'id' | 'title' | 'state'>): WorkRow => ({
  projectId: P, closed: o.state === 'done', priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false, createdAt: 1, updatedAt: 1, closedAt: null, createdBy: 'master',
  owner: { sessionId: `w-${o.id}`, missing: false, title: o.title, kind: 'claude', model: null }, chats: [], lastActivityAt: 1, did: null, needs: null, ...o,
});

beforeEach(() => { useLabsStore.setState({ snapshot: lab(true), load: 'ready' }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); resetNest(); });

describe('IDX-1587 slice 2: the Master row', () => {
  it('shows only with the switch on; the quiet count is the host\'s work.counts', async () => {
    const client = createFakeHost({ 'work.counts': () => ({ open: 7, needsYou: 2, done: 12 }) });
    renderWithIdx(<MasterRow projectId={P} nested />, { client, state: state() });
    const btn = await screen.findByRole('button', { name: /Master/ });
    await waitFor(() => expect(within(btn).getByText('7 open')).toBeTruthy());
    expect(client.calls.filter((c) => c.method === 'work.counts')).toHaveLength(1);
  });
  it('nothing at all while the switch is off, and no work call is made', async () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    const client = createFakeHost({});
    renderWithIdx(<MasterRow projectId={P} nested />, { client, state: state() });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: /Master/ })).toBeNull();
    expect(client.calls.some((c) => c.method === 'work.counts')).toBe(false);
  });
  it('a click with no master yet opens a draft: nothing is created (no session, no ensure) until the first send', async () => {
    const client = createFakeHost({ 'master.get': () => ({ sessionId: null }), 'work.counts': () => ({ open: 0, needsYou: 0, done: 0 }) });
    const { user, store } = renderWithIdx(<MasterRow projectId={P} nested />, { client, state: state() });
    await user.click(await screen.findByRole('button', { name: /Master/ }));
    await waitFor(() => expect(store.getState().masterPending).toEqual({ projectId: P }));
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'master.ensure')).toBe(false);
    expect(store.getState().activeSessionByProject[P] ?? null).toBeNull();
  });
  it('a click with a master chat opens that chat', async () => {
    const client = createFakeHost({ 'work.counts': () => ({ open: 1, needsYou: 0, done: 0 }) });
    const { user, store } = renderWithIdx(<MasterRow projectId={P} nested />, { client, state: state({ m1: master }) });
    await user.click(await screen.findByRole('button', { name: /Master/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('m1'));
  });
  it('masterIdOf picks the project\'s newest master that is not archived', () => {
    const a = makeSession({ id: 'a', projectId: P, role: 'master', createdAt: 1 });
    const b = makeSession({ id: 'b', projectId: P, role: 'master', createdAt: 2, archived: true });
    expect(masterIdOf({ a, b }, P)).toBe('a');
    expect(masterIdOf({ a }, 'other')).toBeNull();
  });
});

describe('IDX-1587 slice 2: the master chat is not a chat of the project\'s list', () => {
  const chat = makeSession({ id: 'c1', projectId: P, title: 'Ordinary chat', providerSessionId: 'prov-c1', createdAt: 5 });
  it('with the switch on the list shows the Master row and the ordinary chat, not the master chat', async () => {
    renderWithIdx(<ThisProject projectId={P} />, { client: createFakeHost({ 'work.counts': () => ({ open: 3, needsYou: 0, done: 0 }) }), state: state({ m1: master, c1: chat }) });
    expect(await screen.findByText('Ordinary chat')).toBeTruthy();
    expect(document.querySelector('[data-master-row]')).not.toBeNull();
    expect(document.querySelector('[data-chat-row="m1"]')).toBeNull();
    expect(document.querySelector('[data-chat-row="c1"]')).not.toBeNull();
  });
  it('with the switch off the list is today\'s: no Master row, and the chat lists like any other', async () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    renderWithIdx(<ThisProject projectId={P} />, { client: createFakeHost({}), state: state({ m1: master, c1: chat }) });
    expect(await screen.findByText('Ordinary chat')).toBeTruthy();
    expect(document.querySelector('[data-master-row]')).toBeNull();
    expect(document.querySelector('[data-chat-row="m1"]')).not.toBeNull();
  });
});

describe('IDX-1587 slice 2: the Work panel', () => {
  const rows: WorkRow[] = [
    row({ id: 'i1', title: 'Limits panel', state: 'needs_you', needs: 'answer', priority: 'high', did: 'Asks which daily cap to plan for' }),
    row({ id: 'i2', title: 'Sidebar redesign', state: 'working', did: 'Changed row spacing' }),
    row({ id: 'i3', title: 'Row height test', state: 'done' }),
    row({ id: 'i4', title: 'No chat yet', state: 'open', owner: null }),
  ];
  it('lists rows by state with the host\'s counts in the header, and a row opens its owner chat', async () => {
    const client = createFakeHost({ 'work.list': () => rows, 'work.counts': () => ({ open: 3, needsYou: 1, done: 1 }) });
    const sessions = { 'w-i1': makeSession({ id: 'w-i1', projectId: P, title: 'Limits panel chat', providerSessionId: 'x' }) };
    const { user, store } = renderWithIdx(<MasterWorkPanel projectId={P} />, { client, state: state(sessions) });
    await screen.findByText('Limits panel');
    expect(document.querySelector('[data-work-head]')?.textContent).toBe('3 open · 1 need you');
    expect(document.querySelector('[data-work-done]')?.textContent).toBe('Done 1 of 4');
    expect([...document.querySelectorAll('[data-work-group]')].map((g) => g.getAttribute('data-work-group'))).toEqual(['needs_you', 'working', 'open', 'done']);
    expect(screen.getByText('Asks which daily cap to plan for')).toBeTruthy();
    expect(document.querySelector('[data-work-item="i1"] ')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /Limits panel/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('w-i1'));
  });
  it('refreshes on work.changed', async () => {
    let list = rows.slice(0, 1);
    const client = createFakeHost({ 'work.list': () => list, 'work.counts': () => ({ open: list.length, needsYou: 1, done: 0 }) });
    renderWithIdx(<MasterWorkPanel projectId={P} />, { client, state: state() });
    await screen.findByText('Limits panel');
    list = rows.slice(0, 2);
    act(() => { client.emit('work.changed', { itemIds: ['i2'], at: 2 }); });
    await screen.findByText('Sidebar redesign');
  });
  it('an empty list says so; off draws nothing', async () => {
    const client = createFakeHost({ 'work.list': () => [], 'work.counts': () => ({ open: 0, needsYou: 0, done: 0 }) });
    const { unmount } = renderWithIdx(<MasterWorkPanel projectId={P} />, { client, state: state() });
    await waitFor(() => expect(document.querySelector('[data-work-empty]')).not.toBeNull());
    unmount();
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    renderWithIdx(<MasterWorkPanel projectId={P} />, { client: createFakeHost({}), state: state() });
    expect(document.querySelector('[data-master-work]')).toBeNull();
  });
});

describe('IDX-1587 slice 2: chat links in a master answer', () => {
  const link = (inMaster: boolean) => (
    <MasterChatContext.Provider value={inMaster}><ChatRefLink id="w1">Sidebar redesign</ChatRefLink></MasterChatContext.Provider>
  );
  const worker = (status: 'working' | 'needs_you' | 'idle') => makeSession({ id: 'w1', projectId: P, title: 'Sidebar redesign', status, providerSessionId: 'x' });
  it('draws the chip with the live state of the chat; only Needs you is amber', async () => {
    const { store } = renderWithIdx(link(true), { client: createFakeHost({}), state: state({ w1: worker('working') }) });
    const chip = await waitFor(() => { const c = document.querySelector('[data-master-chip]'); expect(c).not.toBeNull(); return c as HTMLElement; });
    expect(chip.getAttribute('data-attention')).toBe('running');
    expect(chip.textContent).toContain('Working');
    expect(chip.textContent).toContain('Open chat');
    expect(chip.querySelector('[data-master-chip-state]')?.className).not.toContain('attn');
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, w1: worker('needs_you') }, attention: [{ sessionId: 'w1', projectId: P, kind: 'permission', since: 1 }] })); });
    await waitFor(() => expect(document.querySelector('[data-master-chip]')?.getAttribute('data-attention')).toBe('needs_you'));
    expect(document.querySelector('[data-master-chip-state]')?.className).toContain('attn');
  });
  it('outside a master chat the link is today\'s plain link', () => {
    renderWithIdx(link(false), { client: createFakeHost({}), state: state({ w1: worker('working') }) });
    expect(document.querySelector('[data-master-chip]')).toBeNull();
    expect(document.querySelector('a[data-chat-link="w1"]')).not.toBeNull();
  });
});

describe('IDX-1587 slice 2: the worker crumb', () => {
  function Crumb() { const c = useMasterCrumb('w1', P); return <span data-crumb>{c ? `${c.masterId}|${c.itemTitle ?? ''}` : 'none'}</span>; }
  const sessions = { m1: master, w1: makeSession({ id: 'w1', projectId: P, title: 'Sidebar redesign', providerSessionId: 'x' }), o1: makeSession({ id: 'o1', projectId: P, providerSessionId: 'y' }) };
  it('a worker started by a master knows the master and the work item it owns', async () => {
    setWorkerLinks([{ childId: 'c1', mainId: 'm1', sessionId: 'w1' }]);
    const client = createFakeHost({ 'work.list': () => [row({ id: 'i2', title: 'Sidebar calm-down', state: 'working', owner: { sessionId: 'w1', missing: false, title: 't', kind: 'claude', model: null } })] });
    renderWithIdx(<Crumb />, { client, state: state(sessions) });
    await waitFor(() => expect(document.querySelector('[data-crumb]')?.textContent).toBe('m1|Sidebar calm-down'));
  });
  it('a worker of an ordinary chat gets no crumb', async () => {
    setWorkerLinks([{ childId: 'c1', mainId: 'o1', sessionId: 'w1' }]);
    renderWithIdx(<Crumb />, { client: createFakeHost({}), state: state(sessions) });
    expect(document.querySelector('[data-crumb]')?.textContent).toBe('none');
  });
});

describe('IDX-1587 slice 2: the chat header', () => {
  const full = (active: string) => ({
    ...state({ m1: master, w1: makeSession({ id: 'w1', projectId: P, title: 'Sidebar redesign', providerSessionId: 'x' }) }),
    activeSessionByProject: { [P]: active }, sidebarOpen: true,
    messagesLoad: { m1: { status: 'ready' as const, error: null }, w1: { status: 'ready' as const, error: null } },
  });
  it('a master chat is titled "Master" with its project', async () => {
    mockMatchMedia((q) => q.includes('min-width'));
    renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state: full('m1') });
    await waitFor(() => expect(document.querySelector('[data-master-title]')?.textContent).toContain('Master'));
    expect(document.querySelector('[data-master-title]')?.textContent).toContain('site');
    expect(document.querySelector('[data-master-back]')).toBeNull();
  });
  it('a worker the master started shows "Master › item" and Back to master, which opens the master chat', async () => {
    mockMatchMedia((q) => q.includes('min-width'));
    setWorkerLinks([{ childId: 'c1', mainId: 'm1', sessionId: 'w1' }]);
    const client = createFakeHost({ 'work.list': () => [row({ id: 'i2', title: 'Sidebar calm-down', state: 'working', owner: { sessionId: 'w1', missing: false, title: 't', kind: 'claude', model: null } })] });
    const { user, store } = renderWithIdx(<SessionHeader />, { client, state: full('w1') });
    await waitFor(() => expect(document.querySelector('[data-master-crumb-item]')?.textContent).toBe('Sidebar calm-down'));
    expect(document.querySelector('[data-master-crumb-link]')?.textContent).toBe('Master');
    await user.click(screen.getByRole('button', { name: MASTER_CHAT.master.copy.backToMaster }));
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('m1'));
  });
  it('with the switch off a master chat reads as any chat and a worker has no crumb', async () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    mockMatchMedia((q) => q.includes('min-width'));
    setWorkerLinks([{ childId: 'c1', mainId: 'm1', sessionId: 'w1' }]);
    renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state: full('w1') });
    await screen.findByTestId('header-title');
    expect(document.querySelector('[data-master-crumb]')).toBeNull();
    expect(document.querySelector('[data-master-back]')).toBeNull();
  });
});
