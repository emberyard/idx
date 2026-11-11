import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RECALL, RECALL_CLIS } from '#config';
import type { RecallHit, RecallStatus } from '../host/rpc';
import { closePastChat, usePastChat } from '../recall/pastChat';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PastChatsTab } from './PastChatsTab';

afterEach(() => { closePastChat(); });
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

  it('Resume: a Claude chat in a project is imported there (openImport)', async () => {
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client: host([hit('1')]) });
    await user.click(await screen.findByTestId('past-chat-resume'));
    expect(store.getState().importFor).toBe('p1');
    expect(store.getState().importFocus).toEqual({ cli: 'claude', nativeId: 'n-1' });
  });

  it('Resume: a chat in a folder that is not a project adds the folder, then imports it', async () => {
    const client = host([hit('1', { folder: '/code/other' })], { 'project.create': () => makeProject({ id: 'p9', name: 'other', kind: 'repo', path: '/code/other' }) });
    const { user, store } = renderWithIdx(<PastChatsTab />, { state: ready, client });
    const btn = await screen.findByTestId('past-chat-resume');
    expect(btn).toHaveTextContent('Add project and resume');
    expect(client.calls.some((c) => c.method === 'project.create')).toBe(false);
    await user.click(btn);
    await waitFor(() => expect(store.getState().importFor).toBe('p9'));
    expect(client.calls.filter((c) => c.method === 'project.create').map((c) => c.params)).toEqual([{ path: '/code/other' }]);
  });

  it('a Codex chat is read-only: said on the row, no Resume button at all, Read and Copy resume command stay', async () => {
    const { user } = renderWithIdx(<PastChatsTab />, { state: ready, client: host([hit('2', { cli: 'codex', nativeId: 'cx-1', title: 'Codex chat' })]) });
    const row = await screen.findByTestId('past-chat-row');
    expect(within(row).queryByTestId('past-chat-resume')).toBeNull();
    expect(within(row).getByTestId('past-chat-readonly')).toHaveTextContent('Read only');
    await user.hover(within(row).getByTestId('past-chat-readonly'));
    expect(await screen.findByText(RECALL.page.readOnlyWhy('Codex'))).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: /^More:/ }));
    expect(await screen.findByRole('menuitem', { name: RECALL.page.copyResume })).toBeInTheDocument();
    await user.click(within(row).getByTestId('past-chat-read'));
    expect(usePastChat.getState().open).toMatchObject({ id: '2' });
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
