import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { createActions } from '../store/actions';
import { AllChatsPage } from './AllChatsPage';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }),
  p2: makeProject({ id: 'p2', name: 'billing', kind: 'repo' }),
};
const sessions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
  const id = `c${i}`;
  return [id, makeSession({ id, projectId: i % 2 ? 'p2' : 'p1', title: `Chat number ${i}`, titleSource: 'user', lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000, createdAt: now - i * 60_000 - 1,
    ...(i === 3 ? { status: 'working' as const } : {}), ...(i === 5 ? { pinned: true } : {}) })];
}));
const state = { ...ready, projects, sessions, view: 'chats' as const, chatsFor: null, attention: [makeAttention({ sessionId: 'c7', projectId: 'p2', kind: 'permission', since: now })] };
const list = () => screen.getByRole('listbox', { name: 'All chats' });
const shown = () => [...list().querySelectorAll('[data-all-chat]')].map((e) => e.getAttribute('data-all-chat'));

describe('ticket 1264 All chats page', () => {
  it('is a page in the main area: every chat newest first, with a summary; filters narrow it; Project sort groups by project', async () => {
    const { user } = renderWithIdx(<AllChatsPage />, { state });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('12 chats · 1 need you · 1 working');
    expect(shown().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    expect(list()).toHaveAttribute('aria-multiselectable', 'true');
    await user.click(screen.getByTestId('all-chats-filter-active'));
    expect(shown().sort()).toEqual(['c3', 'c7']);
    await user.click(screen.getByTestId('all-chats-filter-pinned'));
    expect(shown()).toEqual(['c5']);
    await user.click(screen.getByTestId('all-chats-filter-all'));
    await user.click(screen.getByTestId('all-chats-sort'));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Project/ }));
    expect(shown().slice(0, 2)).toEqual(['c1', 'c3']); // billing first, newest first inside it
  });
  it('each row carries the agent mark to the left of the title, as the sidebar rows do, and none at the right', () => {
    renderWithIdx(<AllChatsPage />, { state });
    const row = list().querySelector('[data-all-chat="c0"]') as HTMLElement;
    const mark = row.querySelector('[data-all-chats-agent]') as HTMLElement;
    const title = row.querySelector('[data-row-title], .type-ui.font-medium') as HTMLElement;
    expect(mark.querySelector('svg')).not.toBeNull();
    expect(mark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.querySelectorAll('[data-cli-mark]')).toHaveLength(1);
  });
  it('opens on the project it was asked for (a group header filter), and says so when nothing matches', async () => {
    const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' } });
    expect(shown().every((id) => Number(id!.slice(1)) % 2 === 1)).toBe(true);
    await user.type(screen.getByRole('searchbox'), 'zzz nothing');
    expect(screen.getByText('No chat matches “zzz nothing”')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(shown()).toHaveLength(12);
  });
  it('Space selects, Shift+↓ extends, ⌘A selects all shown, Esc clears; the bar offers what applies, with counts', async () => {
    const { user } = renderWithIdx(<AllChatsPage />, { state });
    list().focus();
    await user.keyboard(' ');
    expect(screen.getByTestId('all-chats-selected')).toHaveTextContent('1 selected');
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(screen.getByTestId('all-chats-selected')).toHaveTextContent('3 selected');
    expect(screen.getByRole('button', { name: /^Pin 3/ })).toBeInTheDocument();
    await user.keyboard('{Meta>}a{/Meta}');
    expect(screen.getByTestId('all-chats-selected')).toHaveTextContent('12 selected');
    expect(screen.getByRole('button', { name: /^Archive 11/ })).toBeInTheDocument(); // the working chat is left alone
    expect(screen.getByRole('button', { name: /^Unpin$/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('all-chats-selected')).toBeNull();
  });
  it('Shift-click on a box selects the range from the last one picked', async () => {
    const { user } = renderWithIdx(<AllChatsPage />, { state });
    await user.click(screen.getByRole('checkbox', { name: 'Select Chat number 1' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Select Chat number 4' }));
    await user.keyboard('{/Shift}');
    expect(screen.getByTestId('all-chats-selected')).toHaveTextContent('4 selected');
  });
  it('bulk Pin pins every picked chat; bulk Archive asks once with the count, then archives them (never deleted)', async () => {
    const calls: string[] = [];
    const client = createFakeHost({
      'session.setPinned': ({ sessionId, pinned }: { sessionId: string; pinned: boolean }) => { calls.push(`pin:${sessionId}:${pinned}`); return { ...sessions[sessionId]!, pinned }; },
      'session.archive': ({ sessionId }: { sessionId: string }) => { calls.push(`archive:${sessionId}`); return { ok: true }; },
    } as never);
    const { user, store } = renderWithIdx(<AllChatsPage />, { state, client });
    await user.click(screen.getByRole('checkbox', { name: 'Select Chat number 0' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Chat number 1' }));
    await user.click(screen.getByRole('button', { name: /^Pin 2/ }));
    await waitFor(() => expect(store.getState().sessions.c0!.pinned).toBe(true));
    expect(calls).toEqual(expect.arrayContaining(['pin:c0:true', 'pin:c1:true']));
    await user.click(screen.getByRole('button', { name: /^Archive 2/ }));
    const dialog = screen.getByRole('dialog', { name: 'Archive 2 chats?' });
    expect(dialog).toHaveTextContent('Nothing is deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Archive 2 chats' }));
    await waitFor(() => expect(calls.filter((c) => c.startsWith('archive:')).sort()).toEqual(['archive:c0', 'archive:c1']));
  });
  it('↵ opens the highlighted chat and leaves the page', async () => {
    const { user, store } = renderWithIdx(<AllChatsPage />, { state });
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(store.getState().view).toBe('chat'));
  });

  describe('ticket 1504: one count, one meaning', () => {
    const archivedOf = (id: string, projectId: string) => makeSession({ id, projectId, title: `Old ${id}`, titleSource: 'user', archived: true, lastEventAt: now, lastActivityAt: now, createdAt: now - 1 });
    const archivedRows = [archivedOf('a1', 'p1'), archivedOf('a2', 'p1'), archivedOf('a3', 'p1'), archivedOf('a4', 'p2'), archivedOf('a5', 'p2')];
    const client = () => createFakeHost({ 'session.list': () => archivedRows, 'project.list': () => Object.values(projects) } as never);

    it('the Archived badge counts what its list shows with the project filter on, and again after the filter is removed', async () => {
      const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' }, client: client() });
      const tab = screen.getByTestId('all-chats-filter-archived');
      await waitFor(() => expect(tab).toHaveTextContent('2'));
      await user.click(tab);
      await waitFor(() => expect(shown()).toEqual(expect.arrayContaining(['a4', 'a5'])));
      expect(shown()).toHaveLength(2);
      expect(tab).toHaveTextContent('2');
      await user.click(screen.getByTestId('all-chats-show-all'));
      await waitFor(() => expect(screen.getByTestId('all-chats-filter-archived')).toHaveTextContent('5'));
    });
    it('the header says what it counts while a project filter is on, with a chip and one click to show all chats', async () => {
      const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' }, client: client() });
      expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('6 chats in billing');
      const chip = screen.getByTestId('all-chats-project-chip');
      expect(chip).toHaveTextContent('billing');
      await user.click(screen.getByTestId('all-chats-show-all'));
      expect(screen.getByTestId('all-chats-summary')).toHaveTextContent('12 chats');
      expect(screen.getByTestId('all-chats-summary')).not.toHaveTextContent(' in ');
      expect(screen.queryByTestId('all-chats-project-chip')).toBeNull();
      expect(screen.queryByTestId('all-chats-show-all')).toBeNull();
    });
    it('removing the chip removes only the project filter', async () => {
      const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' }, client: client() });
      await user.click(screen.getByTestId('all-chats-project-chip'));
      expect(shown()).toHaveLength(12);
    });
    it('an empty list names the filter that emptied it and draws no preview box', async () => {
      const { user } = renderWithIdx(<AllChatsPage />, { state: { ...state, chatsFor: 'p2' }, client: createFakeHost({ 'session.list': () => [], 'project.list': () => Object.values(projects) } as never) });
      expect(document.querySelector('[data-all-chats-preview]')).not.toBeNull();
      await user.click(screen.getByTestId('all-chats-filter-archived'));
      expect(await screen.findByText('No archived chats in billing')).toBeInTheDocument();
      expect(document.querySelector('[data-all-chats-preview]')).toBeNull();
    });
    it('chats saved outside the app are one clear control in the tab row, with the host count, and it opens the Past chats list', async () => {
      const host = createFakeHost({ 'recall.status': () => ({ enabled: true, state: 'ready', chats: 12, messages: 90, bytes: 1, lastPassAt: now, unreadable: [] }) } as never);
      const { user, store } = renderWithIdx(<AllChatsPage />, { state, client: host });
      const btn = screen.getByTestId('all-chats-past');
      expect(btn.tagName).toBe('BUTTON');
      expect(btn).toHaveTextContent('Saved on this Mac');
      await waitFor(() => expect(btn).toHaveTextContent('12'));
      await user.click(btn);
      expect(store.getState().view).toBe('projects');
    });
    it('opening from a project or from the sidebar line always starts on All, never on the last tab used', async () => {
      const { store, client: host } = renderWithIdx(<AllChatsPage />, { state: { ...state, view: 'home' as const } });
      const actions = createActions(host, store);
      actions.openAllChats(null, 'settled');
      expect(store.getState().chatsStartFilter).toBe('settled');
      actions.openAllChats('p2');
      expect(store.getState().chatsStartFilter).toBeNull();
      actions.openAllChats();
      expect(store.getState().chatsStartFilter).toBeNull();
      expect(await screen.findByTestId('all-chats-filter-all')).toHaveAttribute('aria-selected', 'true');
    });
  });
});
