import { LAYOUT, PANES } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatView } from '../app/ChatView';
import { Composer } from '../composer/Composer';
import { RightPanel } from '../panel/RightPanel';
import { SettingsView } from '../settings/SettingsView';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { usePaneStore } from '../panes/paneStore';
import { EMPTY_LAYOUT, hasPane, openPane } from '../panes/paneLayout';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { usePrefs } from '../theme/prefs';
import { AppShell, useShell } from './AppShell';
import { clamp, DEFAULT_SIZES, paneAreaBounds, sidebarWidthFor } from './layout';

/**
 * One test per breakpoint class (responsive size matrix): each layout decision is driven by a measured width
 * (ResizeObserver, faked here) or the window width, and flips exactly at its configured LAYOUT threshold.
 */
const setWindow = (width: number, height = 900) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  act(() => { window.dispatchEvent(new Event('resize')); });
};
const ready = { boot: { status: 'ready' as const, error: null }, windowProjectIds: ['p1'], activeProjectId: 'p1' };
const chat = {
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
};

let ro: ReturnType<typeof installResizeObserver>;
beforeEach(() => { ro = installResizeObserver(); });
afterEach(() => ro.restore());

describe('shell: panel docks or floats by window width', () => {
  const sideAt = (w: number): number => sidebarWidthFor(DEFAULT_SIZES.sidebar, w);
  const shell = <AppShell topBar={<div>top</div>} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={<div>panel</div>} />;
  const panelOpen = { ...ready, rightPanel: { open: true, tab: 'files' as const } };

  it('wide window: docked sidebar, the panes take their share (40%) of the room beside it', () => {
    mockMatchMedia(() => true);
    setWindow(1920);
    renderWithIdx(shell, { state: panelOpen });
    const aside = screen.getByRole('complementary', { name: 'Panel' });
    expect(aside).toHaveAttribute('data-placement', 'dock');
    expect(aside).toHaveStyle({ width: `${clamp((1920 - sideAt(1920)) * PANES.areaShare, paneAreaBounds(1920, sideAt(1920)))}px` });
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toBeInTheDocument();
  });

  it('IDX-1183 R2-63: a 1440 window docks the panel beside the chat (the chat is pushed, never covered), no scrim', () => {
    mockMatchMedia(() => true);
    setWindow(1440);
    renderWithIdx(shell, { state: panelOpen });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
    expect(screen.queryByTestId('details-scrim')).toBeNull();
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
  });

  it('ticket 814: in tiles the sidebar stays docked beside the board, never floating over a tile', () => {
    mockMatchMedia(() => true);
    setWindow(1440);
    renderWithIdx(shell, { state: { ...ready, view: 'tiles' as const, sidebarOpen: true } });
    const col = screen.getByTestId('sidebar-column');
    expect(col).toHaveClass('shrink-0');
    expect(col).not.toHaveClass('absolute');
  });

  it('IDX-1183 R2-64: with no room for both the panel takes the chat\'s place (the chat stays mounted but hidden), with no resize handle and no scrim', () => {
    mockMatchMedia(() => false);
    setWindow(800);
    // ticket 1274: a panel restored open at launch is put away on a narrow window; asking for it is what puts it in the chat's place.
    const { store } = renderWithIdx(shell, { state: ready });
    act(() => { store.setState({ rightPanel: { open: true, tab: 'files' } }); });
    const aside = screen.getByRole('complementary', { name: 'Panel' });
    expect(aside).toHaveAttribute('data-placement', 'replace');
    expect(aside).not.toHaveClass('absolute');
    expect(screen.getByText('chat').closest('main')).toHaveAttribute('hidden');
    expect(screen.queryByRole('separator', { name: 'Resize panel' })).toBeNull();
    expect(screen.queryByTestId('details-scrim')).toBeNull();
  });
  it('IDX-1183 R2-64: the back control in the replacing panel brings the chat back, driven by a real click', async () => {
    mockMatchMedia(() => false);
    setWindow(700);
    const user = userEvent.setup();
    const views = { files: <div>files</div>, browser: <div>b</div>, diff: <div>d</div>, terminal: <div>t</div>, details: <div>x</div> };
    const { store } = renderWithIdx(<AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />, { state: ready });
    act(() => { store.setState({ rightPanel: { open: true, tab: 'files' } }); });
    expect(screen.getByText('chat').closest('main')).toHaveAttribute('hidden');
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    await waitFor(() => expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden'));
  });

  it('ticket 1274: a panel open at launch on a minimum-size window leaves the chat on screen, and comes back when the window is wide again', () => {
    mockMatchMedia(() => false);
    setWindow(LAYOUT.window.minWidth);
    const { store } = renderWithIdx(shell, { state: panelOpen });
    expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull();
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
    expect(store.getState().rightPanel.open).toBe(false);
    mockMatchMedia(() => true);
    setWindow(1920);
    expect(store.getState().rightPanel.open).toBe(true);
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
  });

  it('ticket 1274: narrowing a window with the panel open puts the panel away instead of covering the chat', () => {
    mockMatchMedia(() => true);
    setWindow(1920);
    const { store } = renderWithIdx(shell, { state: panelOpen });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
    mockMatchMedia(() => false);
    setWindow(LAYOUT.window.minWidth);
    expect(store.getState().rightPanel.open).toBe(false);
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
  });

  // IDX-1614 (changes the ticket 1352 case, which pinned 'replace'): the pane asked for last wins and the older one is put away, so the chat stays.
  const withDetails = <AppShell topBar={<div>top</div>} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={<div>panel</div>} details={<div>details</div>} />;
  const lim = { cols: 4, rows: 4 };
  const sidebar280 = { sizes: { ...DEFAULT_SIZES, sidebar: 280 } };
  it('ticket 2018: under the one-column width Details and the pane take turns beside the chat; nothing is closed, and both come back wide', () => {
    mockMatchMedia(() => true);
    setWindow(1280);
    usePaneStore.getState().set('chat:s1', openPane(EMPTY_LAYOUT, 'browser', lim));
    const { store } = renderWithIdx(withDetails, { state: { ...ready, ...chat, ...sidebar280, rightPanel: { open: true, tab: 'browser' as const } } });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
    act(() => { usePaneStore.getState().set('chat:s1', openPane(usePaneStore.getState().get('chat:s1'), 'info', lim)); store.setState({ rightPanel: { open: true, tab: 'info' } }); });
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
    expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull(); // Details is its own column, the pane waits
    expect(screen.getByText('details')).toBeInTheDocument();
    expect(hasPane(usePaneStore.getState().get('chat:s1'), 'browser')).toBe(true);
    // the pane asked for again: Details goes, the chat stays.
    act(() => { usePaneStore.getState().set('chat:s1', openPane(usePaneStore.getState().get('chat:s1'), 'browser', lim)); store.setState({ rightPanel: { open: true, tab: 'browser' } }); });
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
    expect(screen.queryByText('details')).toBeNull();
    expect(hasPane(usePaneStore.getState().get('chat:s1'), 'info')).toBe(true);
    act(() => { setWindow(1920); window.dispatchEvent(new Event('resize')); });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
    expect(screen.getByText('details')).toBeInTheDocument();
    usePaneStore.getState().set('chat:s1', EMPTY_LAYOUT);
  });
  it('IDX-1614: where the chat, Details and the pane all fit (1920), both stay open', () => {
    mockMatchMedia(() => true);
    setWindow(1920);
    usePaneStore.getState().set('chat:s1', openPane(EMPTY_LAYOUT, 'browser', lim));
    const { store } = renderWithIdx(withDetails, { state: { ...ready, ...chat, ...sidebar280, rightPanel: { open: true, tab: 'browser' as const } } });
    act(() => { usePaneStore.getState().set('chat:s1', openPane(usePaneStore.getState().get('chat:s1'), 'info', lim)); store.setState({ rightPanel: { open: true, tab: 'info' } }); });
    expect(screen.getByText('chat').closest('main')).not.toHaveAttribute('hidden');
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'dock');
    expect(screen.getByText('details')).toBeInTheDocument();
    expect(hasPane(usePaneStore.getState().get('chat:s1'), 'browser')).toBe(true);
    usePaneStore.getState().set('chat:s1', EMPTY_LAYOUT);
  });
  it('ticket 1352 (kept by IDX-1614): where even the chat and one pane do not fit, an ask still opens in the chat\'s place with its way back', () => {
    mockMatchMedia(() => true);
    setWindow(1000);
    usePaneStore.getState().set('chat:s1', openPane(EMPTY_LAYOUT, 'browser', lim));
    const { store } = renderWithIdx(withDetails, { state: { ...ready, ...chat, rightPanel: { open: true, tab: 'browser' as const } } });
    act(() => { usePaneStore.getState().set('chat:s1', openPane(usePaneStore.getState().get('chat:s1'), 'info', lim)); store.setState({ rightPanel: { open: true, tab: 'info' } }); });
    expect(store.getState().rightPanel.open).toBe(true);
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveAttribute('data-placement', 'replace');
    expect(hasPane(usePaneStore.getState().get('chat:s1'), 'browser')).toBe(true);
    usePaneStore.getState().set('chat:s1', EMPTY_LAYOUT);
  });

  // ticket 1467 (P2): on a laptop window the undragged panel leaves the chat's text column its reading width.
  const textOf = (aside: HTMLElement, w: number): number => w - sideAt(w) - Number.parseFloat(aside.style.width) - LAYOUT.rightPanel.chatTextInset;
  const diffOpen = { ...ready, rightPanel: { open: true, tab: 'diff' as const } };
  it('ticket 1467: at 1512 an undragged Diff panel leaves the chat text 680 px; at 1440 and 1280 it stops at the panel minimum', () => {
    mockMatchMedia(() => true);
    setWindow(1512);
    const wide = renderWithIdx(shell, { state: diffOpen });
    expect(textOf(screen.getByRole('complementary', { name: 'Panel' }), 1512)).toBe(LAYOUT.rightPanel.chatText);
    wide.unmount();
    for (const w of [1280, 1440]) {
      setWindow(w);
      const { unmount } = renderWithIdx(shell, { state: diffOpen });
      expect(screen.getByRole('complementary', { name: 'Panel' }), `${w}`).toHaveStyle({ width: `${LAYOUT.rightPanel.min}px` });
      unmount();
    }
  });

  it('ticket 1467: a 2576 window keeps the share it had (the text column is already wide)', () => {
    mockMatchMedia(() => true);
    setWindow(2576);
    renderWithIdx(shell, { state: diffOpen });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: `${clamp((2576 - sideAt(2576)) * PANES.areaShare, paneAreaBounds(2576, sideAt(2576)))}px` });
  });

  it('ticket 1467: Files alone is as wide as its tree needs (never under the minimum, never over the default); a dragged width still wins', () => {
    mockMatchMedia(() => true);
    setWindow(1512);
    const full = 1512 - sideAt(1512) - LAYOUT.rightPanel.chatText - LAYOUT.rightPanel.chatTextInset;
    const cases: [number | null, number][] = [[null, full], [250, LAYOUT.rightPanel.min], [350, 350], [900, full]];
    for (const [want, width] of cases) {
      act(() => usePaneStore.getState().setFilesWant(want));
      const { unmount } = renderWithIdx(shell, { state: panelOpen });
      expect(screen.getByRole('complementary', { name: 'Panel' }), `want ${want}`).toHaveStyle({ width: `${width}px` });
      unmount();
    }
    // Diff beside it, or a width the person dragged, is not sized to the tree.
    const { unmount } = renderWithIdx(shell, { state: diffOpen });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: `${full}px` });
    unmount();
    renderWithIdx(shell, { state: { ...panelOpen, sizes: { sidebar: LAYOUT.sidebar.default, panel: 600, composer: 320 } } });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: '600px' });
    act(() => usePaneStore.getState().setFilesWant(null));
  });

  it('a dragged width is kept; the window-scaled default applies only to an undragged panel', () => {
    mockMatchMedia(() => true);
    setWindow(2560);
    renderWithIdx(shell, { state: { ...panelOpen, sizes: { sidebar: 256, panel: 700, composer: 320 } } });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: '700px' });
  });
});

describe('composer: the model chip keeps its name on a compact slab', () => {
  it(`below ${LAYOUT.composerCompactMaxWidth}px the row is marked compact, and the model chip still shows its name (it truncates, never blank)`, () => {
    renderWithIdx(<Composer />, { state: { ...chat, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    const toolbar = screen.getByRole('group', { name: 'Message options' });
    ro.resizeAll(LAYOUT.composerCompactMaxWidth - 1);
    expect(toolbar).toHaveAttribute('data-compact', 'true');
    // ticket 1707: a narrow box merges the four picker words into one chip; it leads with the model's name.
    const merged = document.querySelector('[data-picker="all"]') as HTMLElement;
    expect(merged.querySelector('[data-picker-label]')!.textContent).not.toBe('');
    // The mode chip keeps its label: it is the safety-relevant one.
    expect(screen.getByRole('button', { name: /^Mode:/ })).toHaveTextContent(/\w/);
  });
  it('at the threshold and above the row is not compact, and the model chip shows its name the same way', () => {
    renderWithIdx(<Composer />, { state: { ...chat, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    ro.resizeAll(LAYOUT.composerCompactMaxWidth);
    expect(screen.getByRole('group', { name: 'Message options' })).not.toHaveAttribute('data-compact');
    expect(document.querySelector('[data-picker="all"] [data-picker-label]')!.textContent).not.toBe('');
  });
});

describe('right panel (ticket 1265): the workspace fits its panes to the room it has; tabs stay words', () => {
  const views = { files: <div>files</div>, browser: <div>browser</div>, diff: <div>diff</div>, terminal: <div>terminal</div>, details: <div>details</div>, reports: <div>reports</div>, info: <div>info</div> };
  const project = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } };
  const three = { columns: [
    { id: 'a', size: 0.25, stacks: [{ id: 'sa', size: 1, tabs: ['info' as const], active: 'info' as const }] },
    { id: 'b', size: 0.375, stacks: [{ id: 'sb', size: 1, tabs: ['browser' as const], active: 'browser' as const }] },
    { id: 'c', size: 0.375, stacks: [{ id: 'sc', size: 0.5, tabs: ['terminal' as const], active: 'terminal' as const }, { id: 'sd', size: 0.5, tabs: ['files' as const], active: 'files' as const }] },
  ] };
  const state = { ...ready, ...project, rightPanel: { open: true, tab: 'terminal' as const } };
  it('wide: the groups tile by count (one on top, two below), each with its own header; Details is not among them', () => {
    usePaneStore.setState({ byChat: { 'project:p1': three } });
    renderWithIdx(<RightPanel views={views} />, { state });
    ro.resizeAll(1500);
    expect(document.querySelector('[data-pane-workspace]')).toHaveAttribute('data-groups', '3');
    expect(document.querySelector('[data-pane-tiles]')).toHaveAttribute('data-plan', '3');
    expect([...document.querySelectorAll('[data-group-header]')].map((h) => h.getAttribute('data-group-header'))).toEqual(['browser', 'terminal', 'files']);
    expect(screen.queryByText('info')).toBeNull();
    // The rows share the height by their weights (a broken flex value left an empty strip at the bottom edge).
    const rows = [...document.querySelectorAll<HTMLElement>('[data-pane-row]')];
    expect(rows.map((r) => r.style.flex)).toEqual(['2 1 0%', '1 1 0%']); // the Browser's row is the bigger one
  });
  it('narrow (420): two groups stack and three become one column; the saved arrangement is untouched, so a wider window gets it back', () => {
    usePaneStore.setState({ byChat: { 'project:p1': three } });
    renderWithIdx(<RightPanel views={views} />, { state });
    ro.resizeAll(420);
    expect(document.querySelector('[data-pane-tiles]')).toHaveAttribute('data-plan', '3v');
    expect([...document.querySelectorAll('[data-pane-row]')].map((r) => r.querySelectorAll('section').length)).toEqual([1, 1, 1]);
    expect(usePaneStore.getState().get('project:p1')).toEqual(three);
  });
  it('2 groups: stacked top and bottom under 1000 px, side by side from 1000', () => {
    usePaneStore.setState({ byChat: { 'project:p1': { columns: [{ id: 'a', size: 1, stacks: [{ id: 's', size: 1, tabs: ['browser', 'terminal'], active: 'browser' }] }] } } });
    renderWithIdx(<RightPanel views={views} />, { state });
    ro.resizeAll(900);
    expect(document.querySelector('[data-pane-tiles]')).toHaveAttribute('data-plan', '2v');
    act(() => ro.resizeAll(1100));
    expect(document.querySelector('[data-pane-tiles]')).toHaveAttribute('data-plan', '2h');
  });
});

describe('shell: the narrow-window drawer closes once a destination is picked', () => {
  const Open = () => { const { overlayOpen, setOverlayOpen } = useShell(); return <button type="button" onClick={() => setOverlayOpen(!overlayOpen)}>drawer</button>; };
  const shell = <AppShell topBar={<Open />} sidebar={<nav aria-label="Drawer">list</nav>} main={<div>page</div>} panel={null} />;
  const drawer = () => screen.queryByRole('navigation', { name: 'Drawer' });
  it('a Settings section picked in the drawer closes it, so it no longer covers the page', async () => {
    mockMatchMedia(() => false);
    const { store, user } = renderWithIdx(shell, { state: { ...ready, view: 'settings', settingsSection: 'general' } });
    await user.click(screen.getByRole('button', { name: 'drawer' }));
    expect(drawer()).not.toBeNull();
    act(() => store.setState({ view: 'settings', settingsSection: 'profiles' }));
    expect(drawer()).toBeNull();
  });
  it('Back to chats closes it; opening Settings from the drawer closes it too (ticket 1577: the list is part of the page)', async () => {
    mockMatchMedia(() => false);
    const { store, user } = renderWithIdx(shell, { state: { ...ready, ...chat } });
    await user.click(screen.getByRole('button', { name: 'drawer' }));
    act(() => store.setState({ view: 'settings' }));
    expect(drawer()).toBeNull();
    act(() => store.setState({ view: 'chat' }));
    expect(drawer()).toBeNull();
  });
});

describe('settings: two columns when roomy, one when narrow', () => {
  it(`below ${LAYOUT.settingsSplitMinWidth}px each control stacks under its label`, () => {
    const { container } = renderWithIdx(<SettingsView />, { state: { view: 'settings' } });
    ro.resizeAll(LAYOUT.settingsSplitMinWidth - 1);
    expect(container.querySelector('[data-settings-layout]')).toHaveAttribute('data-settings-layout', 'stack');
    const rows = container.querySelectorAll('[data-row-layout]');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r).toHaveAttribute('data-row-layout', 'stack');
  });
  it('roomy page: label and control side by side', () => {
    const { container } = renderWithIdx(<SettingsView />, { state: { view: 'settings' } });
    ro.resizeAll(LAYOUT.settingsSplitMinWidth);
    expect(container.querySelector('[data-settings-layout]')).toHaveAttribute('data-settings-layout', 'split');
    const rows = [...container.querySelectorAll('[data-row-layout]')];
    expect(rows.length).toBeGreaterThan(1);
    // ticket 1176 (S1): Reset to defaults is one 'Reset a CLI…' button now, so no row of General is wide.
    // ticket 1807.2: a row whose options are long stacks by its own choice, at any width.
    const split = rows.filter((r) => !r.hasAttribute('data-row-stacked-by-choice'));
    for (const r of split) expect(r).toHaveAttribute('data-row-layout', 'split');
  });
});

describe('chat column: fluid, centred reading width', () => {
  afterEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));
  it('the chat column is the size container; composer uses the fluid reading width, centred', () => {
    const { container } = renderWithIdx(<ChatView />, { state: chat });
    expect(container.querySelector('[data-placement]')).toHaveClass('@container');
    const slab = screen.getByRole('form', { name: 'Composer' }).parentElement!;
    expect(slab).toHaveClass('max-w-chat-auto', 'mx-auto', 'w-full');
  });
  it.each([['standard', {}], ['wide', { '--chat-prose': '110ch' }], ['full', { '--chat-measure': 'calc(100cqw - 64px)', '--chat-prose': 'var(--idx-size-prose-measure)' }]] as const)('IDX-1259: the %s width puts its column on the chat column, and the message box shares it', (w, vars) => {
    usePrefs.getState().update({ chatWidth: w });
    const { container } = renderWithIdx(<ChatView />, { state: chat });
    const col = container.querySelector('[data-placement]') as HTMLElement;
    expect(col).toHaveAttribute('data-chat-width', w);
    for (const [k, v] of Object.entries(vars)) expect(col.style.getPropertyValue(k)).toBe(v);
    if (w === 'standard') expect(col.style.getPropertyValue('--chat-measure')).toContain('820px');
    if (w === 'wide') expect(col.style.getPropertyValue('--chat-measure')).toContain('1400px');
    expect(screen.getByRole('form', { name: 'Composer' }).parentElement).toHaveClass('max-w-chat-auto');
  });
});

describe('top bar: labelled buttons go icon-only when very narrow', () => {
  it(`below ${LAYOUT.topBarCompactMaxWidth}px "New chat" drops its label, keeps its name (the Search button left the bar: ticket 1160)`, async () => {
    const { TopBar } = await import('./TopBar');
    renderWithIdx(<TopBar />, { state: { ...ready, sidebarOpen: false } });
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
    ro.resizeAll(LAYOUT.topBarCompactMaxWidth - 1);
    expect(screen.getByRole('banner')).toHaveAttribute('data-compact', 'true');
  });
});
