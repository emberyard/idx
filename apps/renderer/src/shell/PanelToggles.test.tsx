import { keysFor, TOP_BAR } from '#config';
import { formatShortcut } from '../lib/format';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { makeProject, makeSession } from '../test/fixtures';
import { usePaneStore } from '../panes/paneStore';
import { EMPTY_LAYOUT, openPane } from '../panes/paneLayout';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from '../chat/SessionHeader';
import { PanelToggles } from './PanelToggles';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
afterEach(() => setWidth(1024));
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } } as const;
describe('IDX-1570 header panel group', () => {
  it('four buttons in this order, every open one lit; a click opens it or closes it', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { ...base, rightPanel: { open: true, tab: 'files' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(EMPTY_LAYOUT, 'files', { cols: 3, rows: 2 })));
    const names = ['Details', 'Files', 'Browser', 'Shell'];
    expect(TOP_BAR.panelToggles).toHaveLength(names.length);
    expect([...screen.getByTestId('panel-toggles').querySelectorAll('button[data-panel-toggle]')].map((b) => b.getAttribute('aria-label'))).toEqual(names);
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files).toHaveAttribute('aria-pressed', 'true');
    expect(files.className).toContain('aria-pressed:bg-overlay-selected'); // the kit's selected look
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    expect(screen.getByRole('button', { name: 'Browser' })).toHaveAttribute('aria-pressed', 'true');
    expect(files).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    expect(screen.getByRole('button', { name: 'Browser' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(files);
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('ticket 2008: icons at every width, one button a panel and never one Panels menu; the name and key on hover and to VoiceOver', () => {
    for (const w of [720, 2560]) {
      setWidth(w);
      const { unmount } = renderWithIdx(<header><PanelToggles /></header>, { state: base });
      const group = screen.getByTestId('panel-toggles');
      expect([...group.querySelectorAll('button')].map((b) => [b.getAttribute('aria-label'), b.textContent])).toEqual([['Details', ''], ['Files', ''], ['Browser', ''], ['Shell', '']]);
      expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-description', formatShortcut(keysFor('panel.files')));
      unmount();
    }
  });
  const withChat = { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'x', providerSessionId: 'prov' }) } };
  it('ticket 1600: the machine row is the chat menu\'s Panels group (no More button); Changes is a view of Files, not a row (ticket 1930)', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: { ...withChat, rightPanel: { open: false, tab: 'files' } } });
    await user.click(screen.getByRole('button', { name: 'Chat menu' }));
    const menu = screen.getByRole('menu', { name: 'Chat' });
    expect(within(menu).queryByRole('menuitemcheckbox', { name: /Changes/ })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: /This Mac|Where this chat runs/ })).toBeInTheDocument();
    // ticket 2029: the terminal panel is the header's Shell button, so it is not a row here as well.
    expect(within(menu).queryByRole('menuitemcheckbox', { name: /Terminal panel/ })).toBeNull();
  });
  it('ticket 1948: a waiting chat adds no count and no dot to the Details button', () => {
    setWidth(2560);
    const waiting = makeSession({ id: 's1', projectId: 'p1', title: 'x', status: 'needs_you' });
    const perm = { id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'git push' }, suggestions: [], ts: 1 };
    renderWithIdx(<PanelToggles />, { state: { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: waiting }, permissions: { s1: [perm] } } });
    const details = screen.getByRole('button', { name: 'Details' });
    expect(details.textContent).toBe('');
    expect(details.querySelector('[data-needs-dot], [data-needs-count]')).toBeNull();
  });
});
