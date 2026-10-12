import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SessionHeader } from './SessionHeader';

type Handler = (p: Record<string, unknown>) => unknown;
const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1', model: 'opus-x', permissionMode: 'plan' });
const state = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1 },
  models: [{ value: 'opus-x', displayName: 'Big Model', description: '' }],
  messages: { s1: [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello.')] }),
  ] },
};
const setup = () => {
  const r = renderWithIdx(<SessionHeader />, { state });
  const on = (m: string, h: Handler) => { (r.client.handlers as Record<string, Handler>)[m] = h; };
  return { ...r, on };
};
const openMenu = async (user: ReturnType<typeof setup>['user']) => {
  await user.click(screen.getByRole('button', { name: 'Session actions' }));
  return screen.getByRole('menu', { name: 'Session' });
};

describe('SessionHeader', () => {
  it('shows project / title and read-only model + mode chips', () => {
    setup();
    const header = screen.getByRole('banner', { name: 'Session' });
    expect(header).toHaveTextContent('site');
    expect(within(header).getByRole('button', { name: 'Rename session: Add farewell' })).toBeInTheDocument();
    expect(within(header).getByText('Big Model')).toBeInTheDocument();
    expect(within(header).getByText('Plan only')).toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: /Model|Mode/ })).toBeNull();
  });
  it('a quick chat whose sandbox is named after it shows the title once, not "x / x"', () => {
    const box = makeProject({ id: 'p1', name: 'Add farewell', kind: 'sandbox', path: '/s/add-farewell' });
    renderWithIdx(<SessionHeader />, { state: { ...state, projects: { p1: box } } });
    const header = screen.getByRole('banner', { name: 'Session' });
    expect(within(header).queryByText('/')).toBeNull();
    const repo = makeProject({ id: 'p1', name: 'Add farewell', kind: 'repo', path: '/r/add-farewell' });
    renderWithIdx(<SessionHeader />, { state: { ...state, projects: { p1: repo } } });
    expect(screen.getAllByRole('banner', { name: 'Session' })[1]).toHaveTextContent(/Add farewell\s*\/\s*Add farewell/);
  });

  it('a dangerous mode chip is only the error colour (the grey class is merged away)', () => {
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: { ...s1, permissionMode: 'bypass' as const } } } });
    const chip = screen.getByTitle(/Permission mode/);
    expect(chip).toHaveClass('text-error-foreground');
    expect(chip).not.toHaveClass('text-muted-foreground');
  });
  it('title is inline-editable: Enter renames, Esc cancels', async () => {
    const { user, client, on } = setup();
    on('session.rename', (p) => ({ ...s1, title: p.title as string }));
    await user.click(screen.getByRole('button', { name: 'Rename session: Add farewell' }));
    const input = screen.getByRole('textbox', { name: 'Session title' });
    await user.clear(input);
    await user.type(input, 'Farewell helper{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.rename', params: { sessionId: 's1', title: 'Farewell helper' } });
    expect(screen.getByRole('button', { name: 'Rename session: Farewell helper' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rename session: Farewell helper' }));
    await user.type(screen.getByRole('textbox', { name: 'Session title' }), ' nope{Escape}');
    expect(client.calls.filter((c) => (c.method as string) === 'session.rename')).toHaveLength(1);
  });
  it('⋯ menu: every action; Pin is live (session.setPinned) and reads Unpin once pinned', async () => {
    const { user, client } = setup();
    const menu = await openMenu(user);
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent?.split(/(?<=[a-z])(?=[A-Z])/)[0])).toEqual([
      'Rename', 'Pin', 'Fork', 'Archive', 'Copy transcript (Markdown)', 'Pop out to new window⌘⌥N', 'Open in terminal', 'Cursor', 'Finder',
    ]);
    const pin = within(menu).getByRole('menuitem', { name: /Pin/ });
    expect(pin).not.toHaveAttribute('aria-disabled');
    await user.click(pin);
    expect(client.calls).toContainEqual({ method: 'session.setPinned', params: { sessionId: 's1', pinned: true } });
    expect(within(await openMenu(user)).getByRole('menuitem', { name: /Unpin/ })).toBeInTheDocument();
  });
  it('D1: a quick chat\'s menu offers Pin to strip / Unpin from strip (persisted per window); a folder\'s does not', async () => {
    const { user, store } = setup();
    expect(within(await openMenu(user)).queryByRole('menuitem', { name: /strip/ })).toBeNull();
    await user.keyboard('{Escape}');
    act(() => store.setState((s) => ({ projects: { ...s.projects, p1: { ...s.projects.p1!, kind: 'sandbox' as const } } })));
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: 'Pin to strip' }));
    expect(store.getState().pinnedChats).toEqual(['p1']);
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: 'Unpin from strip' }));
    expect(store.getState().pinnedChats).toEqual([]);
  });
  it('menu actions reach the host / bridge', async () => {
    const { user, client, store, on } = setup();
    on('session.fork', () => ({ ...s1, id: 's2', title: 'Add farewell (fork)' }));
    on('session.archive', () => ({ ...s1, archived: true }));
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Copy transcript/ }));
    expect(await navigator.clipboard.readText()).toBe('# Add farewell\n\n## You\n\nhi\n\n## Claude\n\nHello.\n');
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /^Finder/ }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/site');
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Open in terminal/ }));
    expect(store.getState().terminals.p1?.[0]?.launch).toEqual({ type: 'claude-handoff', sessionId: 's1', remoteControl: false });
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Fork/ }));
    expect(client.calls).toContainEqual({ method: 'session.fork', params: { sessionId: 's1' } });
    expect(store.getState().activeSessionByProject.p1).toBe('s2');
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Archive/ }));
    // Archive hides at once with Undo; the host call waits out the Undo window (see actions.test).
    expect(store.getState().pendingArchive).toEqual({ s1: true });
    expect(client.calls.some((c) => c.method === 'session.archive')).toBe(false);
    expect(store.getState().activeSessionByProject.p1).toBeNull();
  });
  it('Rename in the menu opens the inline editor', async () => {
    const { user } = setup();
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Rename/ }));
    expect(screen.getByRole('textbox', { name: 'Session title' })).toHaveFocus();
  });
  it('is hidden when turned off in Settings, and with no session', () => {
    act(() => usePrefs.getState().update({ sessionHeader: false }));
    const { unmount } = renderWithIdx(<SessionHeader />, { state });
    expect(screen.queryByRole('banner', { name: 'Session' })).toBeNull();
    unmount();
    act(() => usePrefs.getState().update({ sessionHeader: true }));
    renderWithIdx(<SessionHeader />, { state: { ...state, activeSessionByProject: { p1: null } } });
    expect(screen.queryByRole('banner', { name: 'Session' })).toBeNull();
  });
});
