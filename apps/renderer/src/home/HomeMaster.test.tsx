import { MASTER_CHAT } from '@idx/protocol/config-master';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { selectActiveSessionId } from '../store/selectors';
import { appMasterIdOf, masterIdOf } from '../master/masterId';
import { HomeMaster } from './HomeMaster';
import { Composer } from '../composer/Composer';
import { sessionLabel } from '../store/selectors';

const C = MASTER_CHAT.home.copy;
const lab = (on: boolean) => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] });
const site = makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site', quick: false });
const api = makeProject({ id: 'p2', name: 'api', kind: 'repo', path: '/code/api', quick: false });
const sandbox = makeProject({ id: 'q1', name: 'chat-q1', kind: 'sandbox', path: '/tmp/q1', quick: true });
const state = { activeProjectId: null, view: 'home' as const, windowProjectIds: ['p1', 'p2', 'q1'], projects: { p1: site, p2: api, q1: sandbox }, sessions: {}, profiles: [makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })], draft: { model: null, mode: 'ask' as const, profileId: 'personal' } };
const counts = [
  { projectId: 'p1', open: 4, needsYou: 1, working: 2, done: 3, workingChats: [] },
  { projectId: 'p2', open: 0, needsYou: 0, working: 0, done: 2, workingChats: [] },
  { projectId: null, open: 1, needsYou: 0, working: 1, done: 0, workingChats: [] },
];

beforeEach(() => { useLabsStore.setState({ snapshot: lab(true), load: 'ready' }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('IDX-1587 slice 4: the app-level master on Home', () => {
  it('shows the box and one card per project plus "Chats with no project", the figures coming from the host\'s work.countsByProject', async () => {
    const client = createFakeHost({ 'work.countsByProject': () => counts });
    renderWithIdx(<HomeMaster />, { client, state });
    expect(await screen.findByPlaceholderText(C.boxPlaceholder)).toBeTruthy();
    // IDX-1602: the SAME composer as the New chat page (same test id, same Send button); no second input remains.
    expect(screen.getByTestId('composer')).toBeInTheDocument();
    expect(screen.getByTestId('composer-send')).toBeInTheDocument();
    expect(document.querySelector('[data-home-master-send]')).toBeNull();
    expect(document.querySelectorAll('textarea')).toHaveLength(1);
    await waitFor(() => expect(document.querySelectorAll('[data-home-master-card]')).toHaveLength(3));
    const line = (key: string) => document.querySelector(`[data-home-master-card="${key}"] [data-row-description]`)?.textContent;
    expect(line('p1')).toBe(C.cardLine(2, 1, 3, 7));
    expect(line('p1')).toBe('2 working · 1 need you · Done 3 of 7');
    expect(line('p2')).toBe('0 working · 0 need you · Done 2 of 2');
    expect(line('none')).toBe('1 working · 0 need you · Done 0 of 1');
    expect(document.querySelector('[data-home-master-card="none"]')?.textContent).toContain(C.noProject);
    // one call, one function: the window never counts and never calls work.counts per project
    expect(client.calls.filter((c) => c.method === 'work.countsByProject')).toHaveLength(1);
    expect(client.calls.some((c) => c.method === 'work.counts')).toBe(false);
  });

  it('IDX-1619: the Home box is the draft message box: its Send sits in a composer-surface without data-in-chat (40 px like New chat) and no wrapper sizes it', async () => {
    const client = createFakeHost({ 'work.countsByProject': () => counts });
    renderWithIdx(<HomeMaster />, { client, state });
    const send = await screen.findByTestId('composer-send');
    const surface = send.closest('.composer-surface');
    expect(surface).not.toBeNull();
    expect(surface?.hasAttribute('data-in-chat')).toBe(false);
    for (let p: Element | null = send.parentElement; p && p !== surface?.parentElement; p = p.parentElement) {
      expect(p.className).not.toMatch(/(^|\s)(size|h|w)-\d|\[data-send\]/);
    }
  });

  it('refreshes on work.changed', async () => {
    let rows = counts.slice(0, 1);
    const client = createFakeHost({ 'work.countsByProject': () => rows });
    renderWithIdx(<HomeMaster />, { client, state });
    await waitFor(() => expect(document.querySelectorAll('[data-home-master-card]')).toHaveLength(1));
    rows = counts;
    act(() => { client.emit('work.changed', { itemIds: ['i'], at: 2 }); });
    await waitFor(() => expect(document.querySelectorAll('[data-home-master-card]')).toHaveLength(3));
  });

  it('with the switch off: nothing is drawn and the host is not asked', async () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    const client = createFakeHost({});
    renderWithIdx(<HomeMaster />, { client, state });
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-home-master]')).toBeNull();
    expect(client.calls.some((c) => c.method === 'work.countsByProject')).toBe(false);
  });

  it('the first send makes the master from the box\'s pickers (no project), opens it and sends the text; nothing is made before', async () => {
    const made = makeSession({ id: 'am', projectId: 'q1', title: 'chat-q1', role: 'master', masterScope: 'all', providerSessionId: 'x' });
    const client = createFakeHost({
      'work.countsByProject': () => counts, 'master.get': () => ({ sessionId: null }),
      'master.ensure': () => ({ sessionId: 'am', created: true, session: made, project: sandbox }),
    });
    const { user, store } = renderWithIdx(<HomeMaster />, { client, state });
    await act(async () => { await Promise.resolve(); });
    expect(client.calls.some((c) => c.method === 'master.ensure' || c.method === 'session.create')).toBe(false);
    await user.type(await screen.findByPlaceholderText(C.boxPlaceholder), 'what is everyone doing');
    await user.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'master.ensure')).toBe(true));
    const call = client.calls.find((c) => c.method === 'master.ensure')!;
    expect(call.params).toMatchObject({ projectId: null, profileId: 'personal', kind: 'claude', asPicked: true });
    await waitFor(() => expect(selectActiveSessionId(store.getState())).toBe('am'));
    expect(client.calls.some((c) => c.method === 'session.create')).toBe(false);
    expect(appMasterIdOf(store.getState().sessions)).toBe('am');
    expect(masterIdOf(store.getState().sessions, 'q1')).toBeNull(); // never a project's master
  });

  it('a later send goes to the master that exists (no second ensure of a new chat) and opens it', async () => {
    const have = makeSession({ id: 'am', projectId: 'q1', title: 'x', role: 'master', masterScope: 'all', providerSessionId: 'x' });
    const client = createFakeHost({ 'work.countsByProject': () => counts, 'master.get': () => ({ sessionId: 'am' }), 'master.ensure': () => { throw new Error('must not make a second master'); } });
    const { user, store } = renderWithIdx(<HomeMaster />, { client, state: { ...state, sessions: { am: have } } });
    await user.type(await screen.findByPlaceholderText(C.boxPlaceholder), 'hand out work');
    await user.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(selectActiveSessionId(store.getState())).toBe('am'));
    expect(client.calls.some((c) => c.method === 'master.ensure')).toBe(false);
  });

  it('a card opens that project\'s master (a draft when it has none); the no-project card opens the Chats side', async () => {
    const client = createFakeHost({ 'work.countsByProject': () => counts, 'master.get': () => ({ sessionId: null }) });
    const { user, store } = renderWithIdx(<HomeMaster />, { client, state });
    await user.click(await screen.findByRole('button', { name: /site/ }));
    await waitFor(() => expect(store.getState().masterPending).toEqual({ projectId: 'p1' }));
    store.setState({ masterPending: null, view: 'home', activeProjectId: null });
    await user.click(screen.getByRole('button', { name: new RegExp(C.noProject) }));
    await waitFor(() => expect(store.getState().masterPending).toBeNull());
    expect(store.getState().view).not.toBe('home');
  });

  it('the app-level master is named from config wherever a chat is named', () => {
    const all = makeSession({ id: 'am', projectId: 'q1', title: 'chat-q1', role: 'master', masterScope: 'all' });
    expect(sessionLabel(all)).toBe(MASTER_CHAT.appMaster.title);
    const plain = makeSession({ id: 'c', projectId: 'p1', title: 'Fix the footer' });
    expect(sessionLabel(plain)).toBe('Fix the footer');
  });

  it('narrow widths: the cards wrap in a row of their own and nothing is cut without a way to read it', async () => {
    const client = createFakeHost({ 'work.countsByProject': () => counts });
    renderWithIdx(<HomeMaster />, { client, state });
    await waitFor(() => expect(document.querySelectorAll('[data-home-master-card]')).toHaveLength(3));
    const list = document.querySelector('[data-home-master-cards]')!;
    expect(list.className).toContain('flex-wrap');
    expect(list.className).toContain('min-w-0');
    for (const li of list.querySelectorAll('li')) { expect(li.className).toContain('min-w-48'); expect(li.className).toContain('flex-1'); }
    // the kit Row cuts a long name and keeps the full text for reading (Truncate); the figures are their own line
    for (const b of list.querySelectorAll('[data-home-master-card]')) expect(b.querySelector('[data-row-description]')).not.toBeNull();
  });

  it('IDX-1602: Home draws the same message box as the New chat page (one component, same parts), with the coordinator\'s own placeholder', async () => {
    const client = createFakeHost({ 'work.countsByProject': () => counts });
    const home = renderWithIdx(<HomeMaster />, { client, state });
    await screen.findByTestId('composer');
    const parts = (root: ParentNode) => ['[data-testid="composer"]', '[data-testid="composer-send"]', '[data-composer-row]', '[data-status-row]'].map((q) => root.querySelectorAll(q).length);
    const homeParts = parts(document);
    const homePlaceholder = document.querySelector('textarea')!.getAttribute('placeholder');
    home.unmount();
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...state, view: 'chat' as const } });
    expect(parts(document)).toEqual(homeParts); // same shape, toolbar and Send button as the New chat page
    expect(homePlaceholder).toBe(C.boxPlaceholder);
    expect(document.querySelector('textarea')!.getAttribute('placeholder')).not.toBe(C.boxPlaceholder);
  });
});
