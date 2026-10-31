import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { menuTree, openGroup } from '../test/chatMenu';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';
import { DEFAULT_NAV } from '../store/nav';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const now = Date.now();
const state = () => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'a' },
  // ticket 66: the project in front is expanded in the sidebar.
  nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now, providerSessionId: 'prov-123' }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', lastEventAt: now - 1000 }),
  },
});
const openVia = (how: 'hover' | 'right-click', title: string) => {
  const row = screen.getByRole('button', { name: new RegExp(title) });
  if (how === 'right-click') fireEvent.contextMenu(row);
  else fireEvent.click(within(row.parentElement!).getByRole('button', { name: 'Chat actions' }));
  return screen.getByRole('menu', { name: 'Chat actions' });
};

describe('sidebar session row menu', () => {
  it('Gemini parity: a started Gemini session gets Show terminal + its resume command (Fork left out, ticket 632); agy ids resume with agy', async () => {
    const st = state();
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...st, sessions: {
      a: makeSession({ id: 'a', projectId: 'p1', kind: 'gemini', title: 'Gem chat', lastEventAt: now, providerSessionId: 'gemini:1f2e-uuid' }),
      b: makeSession({ id: 'b', projectId: 'p1', kind: 'gemini', title: 'Agy chat', lastEventAt: now - 1000, providerSessionId: 'agy:9a9a' }),
      c: makeSession({ id: 'c', projectId: 'p1', kind: 'gemini', title: 'Fresh gem', lastEventAt: now - 2000 }),
    } } });
    const names = (m: HTMLElement) => within(m).getAllByRole('menuitem').map((i) => i.textContent).filter((t) => !t?.startsWith('Move ')); // Move to top / up / down (ticket 298) are tested in reorder.test
    // ticket 632: only rows that can work (no Fork for Gemini, no Retry/Rewind/Stop before anything ran); Copy ▸ and More ▸ hold the rest.
    const tree = (title: string) => { const t = menuTree(openVia('hover', title)); fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' }); return { ...t, top: t.top.filter((x) => !x.startsWith('Move ')) }; };
    const gem = tree('Gem chat');
    expect(gem.top).toEqual(['Rename chat⌘⇧E', 'Pin chat', 'Come back to this', 'Done with this', 'Snooze', 'Pop out to new window⌘⌥N', 'Copy', 'More', 'Archive chatLeaves the sidebar. Undo: Archive page, Restore⌘⇧⌫']);
    expect(gem.Copy).toEqual(['Copy chat ID', 'Copy resume command']);
    expect(gem.More).toEqual(['Snooze Watch alerts', 'Expect this to take or cost', 'Show terminalThe gemini CLI in a terminal (same conversation)']);
    expect(gem.top.some((t) => t.startsWith('Fork'))).toBe(false); // Gemini chats cannot be forked: left out
    openVia('hover', 'Gem chat');
    await user.click(within(await openGroup(user, 'Copy')).getByRole('menuitem', { name: 'Copy resume command' }));
    expect(await navigator.clipboard.readText()).toBe('gemini --resume 1f2e-uuid');
    openVia('hover', 'Gem chat');
    await user.click(within(await openGroup(user, 'More')).getByRole('menuitem', { name: /^Show terminal/ }));
    // ticket 63: one writer at a time applies to Gemini too: nothing moves before the heads-up is confirmed.
    expect(store.getState().terminals.p1 ?? []).toEqual([]);
    await user.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Open in terminal' }));
    expect(store.getState().terminals.p1).toEqual([{ id: expect.any(String), launch: { type: 'claude-handoff', sessionId: 'a', remoteControl: false }, inChat: true }]);
    openVia('hover', 'Agy chat');
    await user.click(within(await openGroup(user, 'Copy')).getByRole('menuitem', { name: 'Copy resume command' }));
    expect(await navigator.clipboard.readText()).toBe('agy --conversation 9a9a');
    // Not started yet: nothing to resume or hand off, so those rows are left out (no "After the first reply" dimmed row).
    const fresh = tree('Fresh gem');
    expect(fresh.Copy).toEqual(['Copy chat ID']);
    expect(fresh.More).toEqual(['Snooze Watch alerts', 'Expect this to take or cost']);
    expect(fresh.top.some((t) => /^(Fork|Retry|Rewind|Stop)/.test(t))).toBe(false);
  });

  it('a hover ⋯ (opacity-only reveal) and right-click open the same menu', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const dots = screen.getAllByRole('button', { name: 'Chat actions' });
    expect(dots).toHaveLength(2);
    // ticket 66: the ⋯ fades in with its wrapper (opacity-only reveal). ticket 565: no Pop out button beside it, that action is in the menu.
    expect(dots[0]!.parentElement).toHaveClass('opacity-0');
    expect(within(dots[0]!.parentElement!).queryByRole('button', { name: /pop out|new window/i })).toBeNull();
    expect(dots[0]).toHaveAttribute('aria-haspopup', 'menu');
    const a = menuTree(openVia('hover', 'Fix login'));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    const b = menuTree(openVia('right-click', 'Fix login'));
    expect(a).toEqual(b);
    // ticket 632: Copy ▸ and More ▸ open in place; rows that cannot work now (Mark as handled, Retry, Rewind, Stop) are left out.
    expect(a).toEqual({
      top: ['Rename chat⌘⇧E', 'Pin chat', 'Come back to this', 'Done with this', 'Snooze', 'Fork chatCopy into a new chat⌘⇧D', 'Pop out to new window⌘⌥N', 'Copy', 'Move down⌘⌥⇧↓', 'More', 'Archive chatLeaves the sidebar. Undo: Archive page, Restore⌘⇧⌫'],
      Copy: ['Copy chat ID', 'Copy resume command'],
      More: ['Snooze Watch alerts', 'Expect this to take or cost', 'Show terminalThe claude CLI in a terminal (same conversation)'],
    });
  });
  it('is fully keyboard operable: arrows + Enter pick, Esc closes back to ⋯', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: state() });
    const dots = within(screen.getByRole('button', { name: /Fix login/ }).parentElement!).getByRole('button', { name: 'Chat actions' });
    dots.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu', { name: 'Chat actions' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(dots).toHaveFocus();
    await user.keyboard('{Enter}f{Enter}'); // type-ahead: Fork
    expect(client.calls).toContainEqual({ method: 'session.fork', params: { sessionId: 'a' } });
  });
  it('Rename chat edits the title in place and saves through session.rename', async () => {
    const { user, client, store } = renderWithIdx(<Sidebar />, { state: state() });
    openVia('right-click', 'Write docs');
    await user.click(screen.getByRole('menuitem', { name: /^Rename chat/ }));
    const box = screen.getByRole('textbox', { name: 'Rename chat' });
    expect(box).toHaveValue('Write docs');
    await user.keyboard('Docs pass{Enter}');
    expect(client.calls).toContainEqual({ method: 'session.rename', params: { sessionId: 'b', title: 'Docs pass' } });
    expect(store.getState().sessions.b?.title).toBe('Docs pass');
    expect(screen.getByRole('button', { name: /Docs pass/ })).toBeInTheDocument();
  });
  it('Archive hides the row at once (the host call waits for the Undo window)', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: state() });
    openVia('hover', 'Write docs');
    await user.click(screen.getByRole('menuitem', { name: /^Archive chat/ }));
    expect(screen.queryByRole('button', { name: /Write docs/ })).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.archive')).toBe(false);
  });
  it('Copy session ID / resume command go to the clipboard; resume needs a provider session', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() });
    openVia('hover', 'Fix login');
    await user.click(within(await openGroup(user, 'Copy')).getByRole('menuitem', { name: 'Copy chat ID' })); // ticket 632: under Copy ▸
    expect(await navigator.clipboard.readText()).toBe('a');
    openVia('hover', 'Fix login');
    await user.click(within(await openGroup(user, 'Copy')).getByRole('menuitem', { name: 'Copy resume command' }));
    expect(await navigator.clipboard.readText()).toBe('claude --resume prov-123');
    const docs = openVia('hover', 'Write docs');
    expect(within(await openGroup(user, 'Copy')).queryByRole('menuitem', { name: 'Copy resume command' })).toBeNull();
    fireEvent.click(within(docs).getAllByRole('menuitem')[0]!); // Back
    expect(within(docs).queryByRole('menuitem', { name: /^Fork chat/ })).toBeNull(); // nothing to fork yet: left out, not dimmed (ticket 632, was ticket 529)
  });
  it('Show terminal hands the session to the CLI in the chat column (ticket 529)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    openVia('hover', 'Fix login');
    await user.click(within(await openGroup(user, 'More')).getByRole('menuitem', { name: /^Show terminal/ })); // ticket 632: under More ▸
    expect(store.getState().terminals.p1 ?? []).toEqual([]); // ticket 63: nothing moves before the heads-up is confirmed
    await user.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Open in terminal' }));
    expect(store.getState().terminals.p1).toEqual([{ id: expect.any(String), launch: { type: 'claude-handoff', sessionId: 'a', remoteControl: false }, inChat: true }]);
  });
});

describe('pin', () => {
  it('Pin floats the row to the top of its group (persisted via session.setPinned); Unpin puts it back', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: state() });
    const titles = () => screen.getAllByRole('button').map((b) => b.textContent ?? '').filter((t) => /Fix login|Write docs/.test(t));
    expect(titles()[0]).toMatch(/^Fix login/);
    openVia('hover', 'Write docs');
    await user.click(screen.getByRole('menuitem', { name: /^Pin chat/ }));
    expect(client.calls).toContainEqual({ method: 'session.setPinned', params: { sessionId: 'b', pinned: true } });
    expect(titles()[0]).toMatch(/^Write docs/);
    expect(screen.getByRole('button', { name: /Write docs/ }).querySelector('[aria-label="Pinned"]')).not.toBeNull();
    openVia('hover', 'Write docs');
    await user.click(screen.getByRole('menuitem', { name: /^Unpin chat/ }));
    expect(client.calls).toContainEqual({ method: 'session.setPinned', params: { sessionId: 'b', pinned: false } });
    expect(titles()[0]).toMatch(/^Fix login/);
  });
});
it('Shift+F10 on a focused row opens its menu', async () => {
  const { user } = renderWithIdx(<Sidebar />, { state: state() });
  screen.getByRole('button', { name: /Write docs/ }).focus();
  await user.keyboard('{Shift>}{F10}{/Shift}');
  expect(screen.getByRole('menu', { name: 'Chat actions' })).toHaveFocus();
});
