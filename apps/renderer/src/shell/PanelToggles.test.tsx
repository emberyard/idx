import { PANEL_MENU, TOP_BAR } from '#config';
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
const narrowHeader = <T,>(run: () => T): T => {
  const proto = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return { width: this.tagName === 'HEADER' ? TOP_BAR.panelLabelsFrom - 40 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
  try { return run(); } finally { HTMLElement.prototype.getBoundingClientRect = proto; }
};

describe('IDX-1570 header panel group', () => {
  it('four named buttons in this order (the panels\' own names), every open one lit; a click opens it or closes it', () => {
    setWidth(1440);
    usePaneStore.setState({ byChat: {} });
    const { store } = renderWithIdx(<PanelToggles />, { state: { ...base, rightPanel: { open: true, tab: 'files' } } });
    act(() => usePaneStore.getState().set('project:p1', openPane(EMPTY_LAYOUT, 'files', { cols: 3, rows: 2 })));
    const names = TOP_BAR.panelToggles.map((t) => PANEL_MENU.tabLabel[t]);
    expect(names).toEqual(['Details', 'Files', 'Browser', 'Shell']);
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
  it('a wide header shows a word beside each icon; a narrow one shows icons with the name on hover', () => {
    setWidth(2560);
    renderWithIdx(<PanelToggles />, { state: base });
    expect(screen.getByTestId('panel-toggles')).toHaveAttribute('data-labelled');
    expect(screen.getByRole('button', { name: 'Shell' }).textContent).toBe('Shell');
    expect(screen.queryByTestId('panel-more')).toBeNull(); // ticket 1600: no More button
  });
  it('a narrow chat header (the toolbar-fit width) gets icons, so the title keeps its room', () => {
    setWidth(2560);
    narrowHeader(() => {
      renderWithIdx(<header><PanelToggles /></header>, { state: base });
      expect(screen.getByTestId('panel-toggles')).not.toHaveAttribute('data-labelled');
      expect(screen.getByRole('button', { name: 'Details' }).textContent).toBe('');
      expect(screen.queryByTestId('panel-more')).toBeNull();
    });
  });
  it('IDX-1655: a header under panelGroupBelow groups the four panels into ONE Panels menu', () => {
    setWidth(720);
    const proto = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { width: this.tagName === 'HEADER' ? TOP_BAR.panelGroupBelow - 60 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    try {
      renderWithIdx(<header><PanelToggles /></header>, { state: base });
      const group = screen.getByTestId('panel-toggles');
      expect(group).toHaveAttribute('data-grouped');
      expect(group.querySelectorAll('button')).toHaveLength(1);
      expect(screen.getByRole('button', { name: TOP_BAR.panelsMenu })).toHaveAttribute('aria-haspopup', 'menu');
    } finally { HTMLElement.prototype.getBoundingClientRect = proto; }
  });
  const withChat = { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'x', providerSessionId: 'prov' }) } };
  it('ticket 1600: Changes and the machine row are the chat menu\'s Panels group (no More button); Changes opens and closes its pane', async () => {
    usePaneStore.setState({ byChat: {} });
    const { user, store } = renderWithIdx(<SessionHeader />, { state: { ...withChat, rightPanel: { open: false, tab: 'files' } } });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    const menu = screen.getByRole('menu', { name: 'Chat' });
    const changes = within(menu).getByRole('menuitemcheckbox', { name: /Changes/ });
    expect(changes).toHaveTextContent(TOP_BAR.panelMore.what.diff!);
    expect(within(menu).getByRole('menuitem', { name: /This Mac|Where this chat runs/ })).toBeInTheDocument();
    await user.click(changes);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(within(screen.getByRole('menu')).getByRole('menuitemcheckbox', { name: /Changes/ })).toHaveAttribute('aria-checked', 'true');
  });
  it('Work is a Panels row only while the chat has agents, with no running count anywhere in the group', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: withChat });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(within(screen.getByRole('menu')).queryByRole('menuitemcheckbox', { name: /^Work/ })).toBeNull();
    expect(document.querySelector('[data-agents-count]')).toBeNull();
  });
  it('Needs you is the only count: an amber dot before the word and the count in plain text, no badge; nothing waiting shows none', () => {
    setWidth(2560);
    const waiting = makeSession({ id: 's1', projectId: 'p1', title: 'x', status: 'needs_you' });
    const perm = { id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'git push' }, suggestions: [], ts: 1 };
    const { unmount } = renderWithIdx(<PanelToggles />, { state: { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: waiting }, permissions: { s1: [perm] } } });
    const details = screen.getByRole('button', { name: 'Details' });
    expect(details.querySelector('[data-needs-dot]')).toBeNull();
    expect(details.querySelector('[data-needs-count]')?.textContent).toBe('1');
    expect(details.querySelector('[data-needs-count]')?.className).toContain('text-attn-text');
    expect(details.querySelector('[data-needs-count]')?.className).not.toMatch(/\bbg-/);
    expect(details.getAttribute('aria-description')).toBe(TOP_BAR.panelMore.needsYou(1));
    unmount();
    renderWithIdx(<PanelToggles />, { state: { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'x', status: 'idle' }) } } });
    expect(screen.getByRole('button', { name: 'Details' }).querySelector('[data-needs-dot]')).toBeNull();
  });
});
