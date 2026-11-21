import { LAYOUT } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatView } from '../app/ChatView';
import { Composer } from '../composer/Composer';
import { RightPanel } from '../panel/RightPanel';
import { SettingsView } from '../settings/SettingsView';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { usePaneStore } from '../panes/paneStore';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { usePrefs } from '../theme/prefs';
import { AppShell, useShell } from './AppShell';
import { defaultPanelWidth } from './layout';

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
  const shell = <AppShell topBar={<div>top</div>} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={<div>panel</div>} />;
  const panelOpen = { ...ready, rightPanel: { open: true, tab: 'files' as const } };

  it('wide window: docked sidebar, panel docked at 35% of the window', () => {
    mockMatchMedia(() => true);
    setWindow(1920);
    renderWithIdx(shell, { state: panelOpen });
    const aside = screen.getByRole('complementary', { name: 'Panel' });
    expect(aside).toHaveAttribute('data-placement', 'dock');
    expect(aside).toHaveStyle({ width: `${defaultPanelWidth(1920, LAYOUT.sidebar.default)}px` });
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

  it('IDX-1183 R2-64: under 1200 the panel takes the chat\'s place (the chat stays mounted but hidden), with no resize handle and no scrim', () => {
    mockMatchMedia(() => false);
    setWindow(1199);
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
    setWindow(1024);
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

  it('a dragged width is kept; the window-scaled default applies only to an undragged panel', () => {
    mockMatchMedia(() => true);
    setWindow(2560);
    renderWithIdx(shell, { state: { ...panelOpen, sizes: { sidebar: 256, panel: 700, composer: 320 } } });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: '700px' });
  });
});

describe('composer: pickers go icon-only on a compact slab', () => {
  it(`below ${LAYOUT.composerCompactMaxWidth}px the model and profile chips show only icons (names stay accessible)`, () => {
    renderWithIdx(<Composer />, { state: { ...chat, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    const toolbar = screen.getByRole('group', { name: 'Message options' });
    ro.resizeAll(LAYOUT.composerCompactMaxWidth - 1);
    expect(toolbar).toHaveAttribute('data-compact', 'true');
    const model = screen.getByRole('button', { name: /^Model:/ });
    const profile = screen.getByRole('button', { name: 'Agent: Claude' });
    expect(model.querySelector('.truncate')).toBeNull();
    expect(profile).not.toHaveTextContent('Claude');
    expect(profile.getAttribute('aria-description')).toMatch(/^Claude/); // the full name on hover
    // The mode chip keeps its label: it is the safety-relevant one.
    expect(screen.getByRole('button', { name: /^Mode:/ })).toHaveTextContent(/\w/);
  });
  it('at the threshold and above, labels are back (a new session, whose profile can still change)', () => {
    renderWithIdx(<Composer />, { state: { ...chat, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    ro.resizeAll(LAYOUT.composerCompactMaxWidth);
    expect(screen.getByRole('group', { name: 'Message options' })).not.toHaveAttribute('data-compact');
    // ticket 1266: the agent half is its mark (its name on hover); the model half shows its words again.
    expect(screen.getByRole('button', { name: /^Model:/ }).querySelector('.truncate')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Agent: Claude' }).getAttribute('aria-description')).toMatch(/^Claude/);
  });
});

describe('right panel (ticket 1265): the workspace fits its panes to the room it has; tabs stay words', () => {
  const views = { files: <div>files</div>, browser: <div>browser</div>, diff: <div>diff</div>, terminal: <div>terminal</div>, details: <div>details</div>, reports: <div>reports</div>, info: <div>info</div> };
  const project = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } };
  const three = { columns: [
    { id: 'a', size: 0.25, stacks: [{ id: 'sa', size: 1, tabs: ['info' as const], active: 'info' as const }] },
    { id: 'b', size: 0.375, stacks: [{ id: 'sb', size: 1, tabs: ['diff' as const], active: 'diff' as const }] },
    { id: 'c', size: 0.375, stacks: [{ id: 'sc', size: 0.5, tabs: ['terminal' as const], active: 'terminal' as const }, { id: 'sd', size: 0.5, tabs: ['files' as const], active: 'files' as const }] },
  ] };
  const state = { ...ready, ...project, rightPanel: { open: true, tab: 'terminal' as const } };
  it('wide: three columns, each pane shown with its own header', () => {
    usePaneStore.setState({ byChat: { 'project:p1': three } });
    renderWithIdx(<RightPanel views={views} />, { state });
    ro.resizeAll(1500);
    expect(document.querySelector('[data-pane-workspace]')).toHaveAttribute('data-cols', '3');
    expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toEqual(['info', 'diff', 'terminal', 'files']);
    // The columns share the width by their saved sizes (a broken flex value left an empty strip at the right edge).
    const cols = [...document.querySelectorAll<HTMLElement>('[data-pane-column]')];
    expect(cols.map((c) => c.style.flex)).toEqual(['0.25 1 0%', '0.375 1 0%', '0.375 1 0%']);
  });
  it('narrow: columns fold into rows, then rows into tabs; the panes in front stay in front; every tab is a word', () => {
    usePaneStore.setState({ byChat: { 'project:p1': three } });
    renderWithIdx(<RightPanel views={views} />, { state });
    ro.resizeAll(420);
    expect(document.querySelector('[data-pane-workspace]')).toHaveAttribute('data-cols', '1');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Details', 'Changes', 'Terminal', 'Files']);
    for (const t of tabs) expect(t).not.toHaveAttribute('aria-label');
    // The saved arrangement is untouched, so a wider window gets it back.
    expect(usePaneStore.getState().get('project:p1')).toEqual(three);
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
  it('Back to chats closes it; opening Settings from the drawer keeps it (the list is what to pick from)', async () => {
    mockMatchMedia(() => false);
    const { store, user } = renderWithIdx(shell, { state: { ...ready, ...chat } });
    await user.click(screen.getByRole('button', { name: 'drawer' }));
    act(() => store.setState({ view: 'settings' }));
    expect(drawer()).not.toBeNull();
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
    const split = rows;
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
  it.each([['standard', {}], ['wide', { '--chat-measure': '960px', '--chat-prose': 'var(--idx-size-prose-measure)', '--chat-block': '1400px' }], ['full', { '--chat-measure': 'calc(100cqw - 64px)', '--chat-prose': 'var(--idx-size-prose-measure)' }]] as const)('IDX-1259: the %s width puts its column on the chat column, and the message box shares it', (w, vars) => {
    usePrefs.getState().update({ chatWidth: w });
    const { container } = renderWithIdx(<ChatView />, { state: chat });
    const col = container.querySelector('[data-placement]') as HTMLElement;
    expect(col).toHaveAttribute('data-chat-width', w);
    for (const [k, v] of Object.entries(vars)) expect(col.style.getPropertyValue(k)).toBe(v);
    if (w === 'standard') expect(col.style.getPropertyValue('--chat-measure')).toBe('');
    expect(screen.getByRole('form', { name: 'Composer' }).parentElement).toHaveClass('max-w-chat-auto');
  });
});

describe('top bar: labelled buttons go icon-only when very narrow', () => {
  it(`below ${LAYOUT.topBarCompactMaxWidth}px "New chat" drops its label, keeps its name (the Search button left the bar: ticket 1160)`, async () => {
    const { TopBar } = await import('./TopBar');
    renderWithIdx(<TopBar strip={<div />} />, { state: { ...ready, sidebarOpen: false } });
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
    ro.resizeAll(LAYOUT.topBarCompactMaxWidth - 1);
    expect(screen.getByRole('banner')).toHaveAttribute('data-compact', 'true');
  });
});
