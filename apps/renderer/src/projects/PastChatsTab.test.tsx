import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RECALL, RECALL_CLIS } from '#config';
import type { RecallFolder, RecallHit, RecallStatus } from '../host/rpc';
import { closePastChat, usePastChat } from '../recall/pastChat';
import { useToasts } from '../ui/Toast';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PastChatsTab } from './PastChatsTab';

afterEach(() => { closePastChat(); useToasts.setState({ items: [] }); });
const NOW = Date.now();
const hit = (id: string, over: Partial<RecallHit> = {}): RecallHit => ({
  id, cli: 'claude', nativeId: `n-${id}`, title: `Chat ${id}`, folder: '/code/idx', startedAt: NOW - 3 * 86_400_000, updatedAt: NOW - 2 * 3_600_000, agent: false,
  seq: 0, role: 'user', snippet: '', matches: [], hits: 0, ts: 0, repeats: [], ...over,
});
const status = (over: Partial<RecallStatus> = {}): RecallStatus => ({ enabled: true, state: 'ready', chats: 6, messages: 60, bytes: 1000, lastPassAt: NOW, unreadable: [], ...over });
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) };
const ready = { projects };

const six = [
  hit('1', { cli: 'claude', title: 'Claude chat' }),
  hit('2', { cli: 'codex', title: 'Codex chat', nativeId: 'cx-1' }),
  hit('3', { cli: 'gemini', title: 'Gemini chat' }),
  hit('4', { cli: 'grok', title: 'Grok chat' }),
  hit('5', { cli: 'cursor', title: 'Cursor chat' }),
  hit('6', { cli: 'antigravity', title: 'Antigravity chat' }),
];
const rowOf = (title: string) => screen.getByText(title).closest('[data-testid="past-chat-row"]') as HTMLElement;
const host = (rows: RecallHit[], extra: Record<string, unknown> = {}) => createFakeHost({ 'recall.status': () => status(), 'recall.recent': () => rows, ...extra } as never);

describe('Projects > Past chats (ticket 1165)', () => {
  // ticket 1405: By folder is the default view now; these tests are about the one list (Newest).
  beforeEach(() => { localStorage.setItem(RECALL.page.viewKey, 'newest'); });
  afterEach(() => { localStorage.removeItem(RECALL.page.viewKey); });
  it('lists chats of every CLI newest first, asking the host for 50 of your own chats, with no query', async () => {
    const client = host(six);
    renderWithIdx(<PastChatsTab />, { state: ready, client });
    expect(await screen.findAllByTestId('past-chat-row')).toHaveLength(6);
    expect(screen.getAllByTestId('past-chat-row').map((r) => r.getAttribute('data-cli'))).toEqual(['claude', 'codex', 'gemini', 'grok', 'cursor', 'antigravity']);
    expect(client.calls.find((c) => c.method === 'recall.recent')?.params).toEqual({ limit: RECALL.recent.defaultLimit, ownOnly: true });
    expect(rowOf('Claude chat')).toHaveTextContent('started 3d · last 2h');
    expect(rowOf('Claude chat')).toHaveTextContent('idx'); // the project's name, not its folder
    for (const cli of RECALL_CLIS) expect(screen.getByRole('radio', { name: cli === 'claude' ? 'Claude Code' : new RegExp(cli, 'i') })).toBeInTheDocument();
  });

  it('Resume: a chat IDX holds opens it; tagged In IDX', async () => {
    const client = host([hit('1', { held: { sessionId: 's9', projectId: 'p1' } })]);
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const row = await screen.findByTestId('past-chat-row');
    expect(row).toHaveTextContent('In IDX');
    await user.click(within(row).getByTestId('past-chat-resume'));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });

  it('ticket 1405 Resume: a Claude chat in a project opens in one click (outside.open), no dialog in between', async () => {
    const client = host([hit('1')], { 'outside.open': () => makeSession({ id: 's-new', projectId: 'p1' }) });
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await user.click(await screen.findByTestId('past-chat-resume'));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
    expect(client.calls.find((c) => c.method === 'outside.open')?.params).toMatchObject({ projectId: 'p1', cli: 'claude', nativeId: 'n-1' });
    expect(store.getState().importFor).toBeNull();
  });

  it('ticket 1405 Resume: when the host cannot open it, the Started elsewhere dialog opens on that chat (it says why)', async () => {
    const client = host([hit('1')], { 'outside.open': () => { throw new Error('switch off'); } });
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await user.click(await screen.findByTestId('past-chat-resume'));
    await waitFor(() => expect(store.getState().importFor).toBe('p1'));
    expect(store.getState().importFocus).toEqual({ cli: 'claude', nativeId: 'n-1' });
  });

  it('Resume: a chat in a folder that is not a project adds the folder, then imports it', async () => {
    const client = host([hit('1', { folder: '/code/other' })], { 'project.create': () => makeProject({ id: 'p9', name: 'other', kind: 'repo', path: '/code/other' }), 'outside.open': () => makeSession({ id: 's9', projectId: 'p9' }) });
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const btn = await screen.findByTestId('past-chat-resume');
    // IDX-1555: the same word as every other chat; no "Add as project" button at row level.
    expect(btn).toHaveTextContent(/^Resume$/);
    expect(screen.queryByText('Add project and resume')).toBeNull();
    expect(screen.queryByText(RECALL.page.addAsProject)).toBeNull();
    expect(client.calls.some((c) => c.method === 'project.create')).toBe(false);
    await user.click(btn);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'outside.open')?.params).toMatchObject({ projectId: 'p9', cli: 'claude', nativeId: 'n-1' }));
    expect(client.calls.filter((c) => c.method === 'project.create').map((c) => c.params)).toEqual([{ path: '/code/other' }]);
    expect(store.getState().projects.p9).toBeDefined();
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain('Added other to Projects'));
  });

  it('IDX-1555: Undo on the toast removes the project the click added (IDX data only)', async () => {
    const mk = () => host([hit('1', { folder: '/code/other' })], { 'project.create': () => makeProject({ id: 'p9', name: 'other', kind: 'repo', path: '/code/other' }), 'outside.open': () => makeSession({ id: 's9', projectId: 'p9' }),
      'project.archive': () => makeProject({ id: 'p9' }), 'project.delete': () => undefined });
    const client = mk();
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await user.click(await screen.findByTestId('past-chat-resume'));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.action?.label === RECALL.page.undo)).toBe(true));
    useToasts.getState().items.find((t) => t.action?.label === RECALL.page.undo)!.action!.onClick();
    await waitFor(() => expect(client.calls.some((c) => c.method === 'project.delete')).toBe(true));
    expect(client.calls.filter((c) => c.method === 'project.delete').map((c) => c.params)).toEqual([{ projectId: 'p9' }]);
    await waitFor(() => expect(store.getState().projects.p9).toBeUndefined());
  });

  it('ticket 1405: a Codex chat resumes here too (IDX-1167 adopts Codex threads); Read and Copy resume command stay', async () => {
    const client = host([hit('2', { cli: 'codex', nativeId: 'cx-1', title: 'Codex chat' })], { 'outside.open': () => makeSession({ id: 's-cx', projectId: 'p1', kind: 'codex' }) });
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const row = await screen.findByTestId('past-chat-row');
    expect(within(row).queryByTestId('past-chat-readonly')).toBeNull();
    await user.click(within(row).getByRole('button', { name: /^More:/ }));
    expect(await screen.findByRole('menuitem', { name: RECALL.page.copyResume })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(row).getByTestId('past-chat-read'));
    expect(usePastChat.getState().open).toMatchObject({ id: '2' });
    await user.click(within(row).getByTestId('past-chat-resume'));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'outside.open')?.params).toMatchObject({ projectId: 'p1', cli: 'codex', nativeId: 'cx-1' }));
  });

  it('pages by before + beforeId as you scroll: no repeat, stops on a short page', async () => {
    const all = Array.from({ length: 70 }, (_, i) => hit(String(i + 1), { updatedAt: NOW - i * 1000 }));
    const client = createFakeHost({
      'recall.status': () => status(),
      'recall.recent': (p: { before?: number; beforeId?: string }) => (p.before === undefined ? all.slice(0, 50) : all.filter((h) => h.updatedAt < p.before! || (h.updatedAt === p.before && Number(h.id) < Number(p.beforeId))).slice(0, 50)),
    } as never);
    renderWithIdx(<PastChatsTab />, { state: ready, client });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.recent')).toHaveLength(2));
    expect(client.calls.filter((c) => c.method === 'recall.recent')[1]?.params).toMatchObject({ before: all[49]!.updatedAt, beforeId: '50' });
    await waitFor(() => expect(document.querySelector('[data-testid="projects-past"] [data-total]')?.getAttribute('data-total')).toBe('70'));
    expect(client.calls.filter((c) => c.method === 'recall.recent')).toHaveLength(2);
  });

  it('typing searches (recall.search); the CLI chips, the project filter and Hide agent runs narrow the list', async () => {
    const client = host(six, { 'recall.search': () => [hit('3', { cli: 'gemini', title: 'Gemini chat' })] });
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-chat-row');
    await user.click(screen.getByRole('radio', { name: 'Codex' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.recent').at(-1)?.params).toEqual({ limit: 50, cli: 'codex', ownOnly: true }));
    await user.click(screen.getByRole('switch', { name: RECALL.page.hideAgent }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.recent').at(-1)?.params).toEqual({ limit: 50, cli: 'codex' }));
    await user.click(screen.getByTestId('past-chats-project'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'idx' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.recent').at(-1)?.params).toEqual({ limit: 50, cli: 'codex', folder: '/code/idx' }));
    await user.type(screen.getByRole('searchbox', { name: /Search past chats/ }), 'gemini');
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.search').at(-1)?.params).toMatchObject({ query: 'gemini', cli: 'codex', folder: '/code/idx' }));
  });

  it('index off: says so with Turn on, which sets recallIndex and rebuilds', async () => {
    let on = false;
    const client = createFakeHost({
      'recall.status': () => status({ enabled: on, state: on ? 'building' : 'off', chats: 0 }),
      'recall.recent': () => [],
      'settings.set': () => { on = true; return {} as never; },
      'recall.rebuild': () => status({ state: 'building', chats: 12 }),
    } as never);
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    expect(await screen.findByText(RECALL.page.off)).toBeInTheDocument();
    await user.click(screen.getByTestId('past-chats-turn-on'));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'recall.rebuild')).toBe(true));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ recallIndex: true });
    expect(await screen.findByText(RECALL.page.building(12))).toBeInTheDocument();
  });

  it('names a CLI whose history cannot be read, in one line', async () => {
    renderWithIdx(<PastChatsTab />, { state: ready, client: createFakeHost({ 'recall.status': () => status({ unreadable: [{ cli: 'grok', reason: 'x' }] }), 'recall.recent': () => six } as never) });
    expect(await screen.findByTestId('past-chats-unreadable')).toHaveTextContent('Could not read: Grok.');
  });

  it('reading never writes: the tab calls only recall.*, status, settings and the folder add the person asked for', async () => {
    const client = host(six);
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-chat-row');
    await user.click(within(rowOf('Claude chat')).getByTestId('past-chat-read'));
    const methods = new Set(client.calls.map((c) => c.method));
    expect([...methods].filter((m) => !/^recall\./.test(m))).toEqual([]);
  });

  it('IDX-1183: a Cursor chat (no folder, no start time) says "Folder not recorded" and "start not recorded", with the last change it has', async () => {
    renderWithIdx(<PastChatsTab />, { state: ready, client: host([hit('7', { cli: 'cursor', title: 'Cursor only', folder: '', startedAt: 0, updatedAt: NOW - 2 * 3_600_000 })]) });
    const row = (await screen.findByText('Cursor only')).closest('[data-testid="past-chat-row"]') as HTMLElement;
    expect(row).toHaveTextContent('Folder not recorded');
    expect(within(row).getByTestId('past-chat-when')).toHaveTextContent('start not recorded · last 2h');
    expect(row).not.toHaveTextContent('No folder');
  });
});

describe('IDX-1555 repeats fold', () => {
  afterEach(() => { localStorage.removeItem(RECALL.page.viewKey); });
  it('chats in one folder with the same first message show as one row with a count that expands; a different one stays apart', async () => {
    const same = (id: string) => hit(id, { title: `Worker ${id}`, snippet: 'Run the nightly audit' });
    const chats = [same('1'), same('2'), same('3'), hit('4', { title: 'Other', snippet: 'Something else' }), same('5')];
    const client = createFakeHost({ 'recall.status': () => status(), 'recall.recent': () => [], 'recall.folders': () => [{ folder: '/code/idx', count: 5, updatedAt: NOW, clis: ['claude'], chats }] } as never);
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-chat-row');
    expect(screen.getAllByTestId('past-chat-row')).toHaveLength(3); // 1 (+2 folded), 4, 5 (not a neighbour of 1)
    const toggle = screen.getByTestId('past-repeats-toggle');
    expect(toggle).toHaveTextContent('2 more with the same first message');
    expect(client.calls.filter((c) => c.method === 'recall.folders')).toHaveLength(1);
    await user.click(toggle);
    expect(screen.getAllByTestId('past-chat-row')).toHaveLength(5);
    expect(client.calls.filter((c) => c.method.startsWith('recall.') && c.method !== 'recall.status').length).toBe(1);
  });
});

describe('IDX-1555 a folder that is gone', () => {
  afterEach(() => { localStorage.removeItem(RECALL.page.viewKey); });
  it('dims Resume with the reason, never calls project.create, and Read still works', async () => {
    const chats = [hit('3', { cli: 'gemini', title: 'Old work', folder: '/work/gone' })];
    const client = createFakeHost({ 'recall.status': () => status(), 'recall.recent': () => [], 'recall.folders': () => [{ folder: '/work/gone', count: 1, updatedAt: NOW, clis: ['gemini'], chats, missing: true }] } as never);
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const resume = await screen.findByTestId('past-chat-resume');
    expect(resume).toBeDisabled();
    await user.hover(resume.parentElement as HTMLElement);
    expect(await screen.findByText(RECALL.page.folderMissingWhy('/work/gone'))).toBeInTheDocument();
    await user.click(screen.getByTestId('past-chat-read'));
    expect(usePastChat.getState().open?.id).toBe('3');
    expect(client.calls.some((c) => c.method === 'project.create')).toBe(false);
    expect(screen.queryByTestId('past-folder-menu')).toBeNull();
  });
});

describe('ticket 1405 Past chats by folder (the default view)', () => {
  afterEach(() => { localStorage.removeItem(RECALL.page.viewKey); });
  const group = (folder: string, chats: RecallHit[], over: Partial<RecallFolder> = {}): RecallFolder => ({
    folder, count: chats.length, updatedAt: chats[0]?.updatedAt ?? 0, clis: [...new Set(chats.map((c) => c.cli))], chats, ...over,
  });
  const groups = [
    group('/code/idx', [hit('1', { title: 'Fix the picker' }), hit('2', { cli: 'codex', title: 'Review the diff', nativeId: 'cx-2' })], { count: 9 }),
    group('/work/stenograph', [hit('3', { cli: 'gemini', title: 'Identity pooling', folder: '/work/stenograph' })]),
    group('', [hit('4', { cli: 'cursor', title: 'Cursor only', folder: '' })]),
  ];
  const fhost = (extra: Record<string, unknown> = {}) => createFakeHost({ 'recall.status': () => status(), 'recall.recent': () => [], 'recall.folders': () => groups, ...extra } as never);
  const folderOf = (name: string) => screen.getAllByTestId('past-folder').find((f) => f.getAttribute('aria-label') === name) as HTMLElement;

  it('opens grouped by folder: one block per folder, newest folder first, with its name, count, tools and newest chats; no flat list is read', async () => {
    const client = fhost();
    renderWithIdx(<PastChatsTab />, { state: ready, client });
    const blocks = await screen.findAllByTestId('past-folder');
    expect(blocks.map((b) => b.getAttribute('data-folder'))).toEqual(['/code/idx', '/work/stenograph', '']);
    expect(client.calls.find((c) => c.method === 'recall.folders')?.params).toEqual({ limit: RECALL.folders.defaultLimit, offset: 0, ownOnly: true });
    expect(client.calls.some((c) => c.method === 'recall.recent')).toBe(false);
    const idx = folderOf('idx');
    expect(within(idx).getByTestId('past-folder-count')).toHaveTextContent('9 chats');
    expect(within(idx).getAllByTestId('past-chat-row')).toHaveLength(2);
    expect(within(idx).getByTestId('past-folder-project')).toHaveTextContent(RECALL.page.isProject);
    // A folder that is not a project offers Add as project; one with no recorded folder offers neither.
    expect(within(folderOf('stenograph')).getByTestId('past-folder-menu')).toBeInTheDocument();
    expect(within(folderOf(RECALL.page.folderNone)).queryByTestId('past-folder-menu')).toBeNull();
    expect(within(idx).queryByTestId('past-folder-menu')).toBeNull();
    expect(within(folderOf(RECALL.page.folderNone)).queryByTestId('past-folder-project')).toBeNull();
  });

  it('Add as project is the ordinary project.create for that folder, and nothing else', async () => {
    const client = fhost({ 'project.create': () => makeProject({ id: 'p7', name: 'stenograph', kind: 'repo', path: '/work/stenograph' }) });
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-folder');
    await user.click(within(folderOf('stenograph')).getByTestId('past-folder-menu'));
    await user.click(await screen.findByRole('menuitem', { name: RECALL.page.addAsProject }));
    await waitFor(() => expect(store.getState().projects.p7).toBeDefined());
    expect(client.calls.filter((c) => c.method === 'project.create').map((c) => c.params)).toEqual([{ path: '/work/stenograph' }]);
    expect(client.calls.some((c) => c.method === 'outside.open')).toBe(false);
    // Now a project: its rows say Resume, not "Add project and resume".
    await waitFor(() => expect(within(folderOf('stenograph')).getByTestId('past-chat-resume')).toHaveTextContent(RECALL.page.resume));
  });

  it('Show all lists that one folder exactly (newest first); All folders goes back', async () => {
    const client = fhost({ 'recall.recent': () => [hit('1'), hit('5'), hit('6')] });
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-folder');
    await user.click(within(folderOf('idx')).getByTestId('past-folder-all'));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'recall.recent')?.params).toEqual({ limit: RECALL.recent.defaultLimit, folder: '/code/idx', exact: true, ownOnly: true }));
    expect(await screen.findAllByTestId('past-chat-row')).toHaveLength(3);
    await user.click(screen.getByTestId('past-folders-back'));
    expect(await screen.findAllByTestId('past-folder')).toHaveLength(3);
  });

  it('Newest switches to the one list and is remembered; words in the box always search', async () => {
    const client = fhost({ 'recall.recent': () => [hit('1')], 'recall.search': () => [hit('3', { cli: 'gemini', title: 'Gemini chat' })] });
    const { user, unmount } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await screen.findAllByTestId('past-folder');
    await user.click(screen.getByRole('radio', { name: RECALL.page.view.newest }));
    expect(await screen.findAllByTestId('past-chat-row')).toHaveLength(1);
    expect(screen.queryByTestId('past-folder')).toBeNull();
    expect(localStorage.getItem(RECALL.page.viewKey)).toBe('newest');
    unmount();
    renderWithIdx(<PastChatsTab />, { state: ready, client: fhost({ 'recall.recent': () => [hit('1')] }) });
    expect(await screen.findAllByTestId('past-chat-row')).toHaveLength(1);
    localStorage.removeItem(RECALL.page.viewKey);
    const c2 = fhost({ 'recall.search': () => [hit('3', { cli: 'gemini', title: 'Gemini chat' })] });
    const r2 = renderWithIdx(<PastChatsTab />, { state: ready, client: c2 });
    await r2.findAllByTestId('past-folder');
    await r2.user.type(r2.getAllByRole('searchbox', { name: /Search past chats/ }).at(-1)!, 'pool');
    await waitFor(() => expect(c2.calls.some((c) => c.method === 'recall.search')).toBe(true));
  });

  it('a full page offers Show more folders, which asks for the next page by offset', async () => {
    const many = Array.from({ length: RECALL.folders.defaultLimit }, (_, i) => group(`/f/${i}`, [hit(`g${i}`, { folder: `/f/${i}` })]));
    const client = fhost({ 'recall.folders': (p: { offset?: number }) => (p.offset ? [group('/f/last', [hit('z', { folder: '/f/last' })])] : many) });
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    await waitFor(() => expect(screen.getAllByTestId('past-folder')).toHaveLength(RECALL.folders.defaultLimit));
    await user.click(screen.getByTestId('past-folders-more'));
    await waitFor(() => expect(screen.getAllByTestId('past-folder')).toHaveLength(RECALL.folders.defaultLimit + 1));
    expect(client.calls.filter((c) => c.method === 'recall.folders').at(-1)?.params).toMatchObject({ offset: RECALL.folders.defaultLimit });
    expect(screen.queryByTestId('past-folders-more')).toBeNull();
  });
});

describe('ticket 1405: chats under another Claude account', () => {
  beforeEach(() => { localStorage.setItem(RECALL.page.viewKey, 'newest'); });
  afterEach(() => { localStorage.removeItem(RECALL.page.viewKey); });
  it("names the account on the row; one IDX does not hold is read here and says why it is not resumed; one IDX holds opens", async () => {
    const client = createFakeHost({ 'recall.status': () => status(), 'recall.recent': () => [
      hit('1', { title: 'On second', account: 'Second Claude Sub' }),
      hit('2', { title: 'Held on second', account: 'Second Claude Sub', held: { sessionId: 's2', projectId: 'p1' } }),
    ] } as never);
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const row = (await screen.findByText('On second')).closest('[data-testid="past-chat-row"]') as HTMLElement;
    expect(within(row).getByTestId('past-chat-account')).toHaveTextContent('Second Claude Sub');
    expect(within(row).queryByTestId('past-chat-resume')).toBeNull();
    await user.hover(within(row).getByTestId('past-chat-readonly'));
    expect(await screen.findByText(RECALL.page.otherAccountWhy('Second Claude Sub'))).toBeInTheDocument();
    const held = screen.getByText('Held on second').closest('[data-testid="past-chat-row"]') as HTMLElement;
    expect(within(held).getByTestId('past-chat-resume')).toHaveTextContent(RECALL.page.open);
  });
});
