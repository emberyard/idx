import { act, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PANES } from '#config';
import { usePaneStore } from '../panes/paneStore';
import { parseLayout } from '../panes/paneLayout';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { usePanelPopOut } from './panelPopOut';
import { renderWithIdx } from '../test/render';
import { dropZone, PanesFollowChat, RightPanel, withoutEmptyOpened } from './RightPanel';
import { detailsMemory, resetDetailsMemoryForTests } from '../details/detailsMemory';
import { AppShell } from '../shell/AppShell';

beforeEach(() => { usePaneStore.setState({ byChat: {} }); });
const inProject = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } };

// ticket 1265: panes, not one tab row. ticket 1274 (real-app sweep D33): asking for a pane (header button, key, a click in the chat) brings it
// forward as a tab of the pane in front; it never adds a column (four clicks left the chat 270 px wide). Side by side is a drag.
it('asking for panes adds tabs to the pane in front, never a column; closing takes them out; the last one closes the panel', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p>, info: <p>info view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('tabpanel')).toHaveTextContent('files view');
  for (const t of ['diff', 'browser', 'terminal', 'info'] as const) act(() => store.setState({ rightPanel: { open: true, tab: t } }));
  const saved = usePaneStore.getState().get('project:p1');
  expect(saved.columns).toHaveLength(1);
  expect(saved.columns[0]!.stacks).toHaveLength(1);
  expect(saved.columns[0]!.stacks[0]!.tabs).toEqual(['files', 'diff', 'browser', 'terminal', 'info']);
  expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toEqual(['info view']);
  act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
  expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toEqual(['diff view']);
  for (const n of ['Files', 'Browser', 'Terminal', 'Details']) await user.click(screen.getByRole('button', { name: `Close ${n}` }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'diff' });
  await user.click(screen.getByRole('button', { name: 'Close Changes' }));
  expect(store.getState().rightPanel.open).toBe(false);
});

it('a stack of tabs: a tab click brings its pane to the front', async () => {
  usePaneStore.setState({ byChat: { 'project:p1': { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['files', 'diff'], active: 'files' }] }] } } });
  const views = { files: <p>files view</p>, diff: <p>diff view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('tab', { name: 'Changes' }));
  expect(store.getState().rightPanel.tab).toBe('diff');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('diff view');
  expect(screen.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true');
});

it('the header button maximizes and restores the panel (audit Later)', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Maximize panel' }));
  expect(store.getState().panelMaximized).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Restore panel' }));
  expect(store.getState().panelMaximized).toBe(false);
});

// IDX-565 (supersedes ticket 639's header button): Pop out is a row of the panel menu, never a header button; the row is left out when
// the tab has nothing to pop out; Maximize and Close stay where they were.
it('Pop out is in the panel menu, not a header button, and only when the tab has something to pop out', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
  expect(screen.queryByRole('button', { name: 'Pop out to new window' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Pop out to new window' }));
  expect(getPreloadMock().views.popOut).toHaveBeenCalledWith({ kind: 'diff', projectId: 'p1', ref: {} });
  // ticket 1247: Opened (was Details) is a tab only while something is open or it is in front (the ⌃⌘5 shortcut).
  expect(screen.queryByRole('tab', { name: 'Opened' })).toBeNull();
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  expect(screen.getByRole('tab', { name: 'Opened' })).toHaveAttribute('aria-selected', 'true');
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  expect(await screen.findByRole('menuitem', { name: /Maximize panel/ })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Pop out to new window' })).toBeNull();
  await user.keyboard('{Escape}');
  const run = vi.fn();
  act(() => usePanelPopOut.getState().set('details', run));
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Pop out to new window' }));
  expect(run).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Pop out to new window' })).toBeNull();
  act(() => usePanelPopOut.getState().set('details', null));
});

it('the panel menu closes and maximizes the panel too', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: /Maximize panel/ }));
  expect(store.getState().panelMaximized).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Panel menu' }));
  await user.click(await screen.findByRole('menuitem', { name: /Close panel/ }));
  expect(store.getState().rightPanel.open).toBe(false);
});

// IDX-1183 UX-39: the Changes tab of a chat with no changes used to fold the whole panel into a 28 px icon rail. It opens like every tab now.
it('UX-39: clicking Changes in a chat with no changes keeps the panel open on that tab (no rail)', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>No changes in this chat yet</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { store } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: { boot: { status: 'ready' as const, error: null }, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'files' } } },
  );
  act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'diff' });
  expect(screen.getAllByRole('tabpanel').some((p) => /No changes in this chat yet/.test(p.textContent ?? ''))).toBe(true);
  expect(screen.queryByTestId('panel-rail')).toBeNull();
  expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
});

it('IDX-1183 r3: under 1200px the Chat tab says Writing while a reply is running', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 });
  const views = { files: <p>files</p>, browser: <p>b</p>, diff: <p>d</p>, terminal: <p>t</p>, details: <p>e</p> };
  const { store } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: {
      boot: { status: 'ready', error: null },
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1' }) },
      activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
    } },
  );
  // ticket 1274: on a narrow window the panel takes the chat's place only when asked for (not when restored at launch).
  act(() => { store.setState({ rightPanel: { open: true, tab: 'files' } }); });
  const back = screen.getByRole('button', { name: /Writing/ });
  expect(back).toHaveAttribute('data-live', 'true');
});

it('ticket 1247: pane tabs are words, never bare icons', () => {
  usePaneStore.setState({ byChat: { 'project:p1': { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['diff', 'files', 'browser', 'reports', 'terminal'], active: 'files' }] }] } } });
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, reports: <p>reports view</p> };
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  const tabs = screen.getAllByRole('tab');
  expect(tabs.map((t) => t.textContent)).toEqual(['Changes', 'Files', 'Browser', 'Reports', 'Terminal']);
  for (const t of tabs) expect(t.querySelector('svg')).toBeNull();
});

it('IDX-1259: tabs that cannot all show their words become icons with the name on hover, never a cut word', () => {
  usePaneStore.setState({ byChat: { 'project:p1': { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['diff', 'files', 'browser', 'reports', 'terminal'], active: 'files' }] }] } } });
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, reports: <p>reports view</p> };
  const sw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
  const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return (this as HTMLElement).getAttribute('role') === 'tablist' ? 520 : 0; } });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 300; } });
  try {
    renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-label'))).toEqual(['Changes', 'Files', 'Browser', 'Reports', 'Terminal']);
    for (const t of tabs) { expect(t.querySelector('svg')).not.toBeNull(); expect(t.textContent).toBe(''); }
  } finally {
    if (sw) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', sw); else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
    if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw); else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  }
});

it('ticket 1247 r2 / ticket 1265: Opened is a pane only once something is opened from the chat', () => {
  const views = { files: <p>files view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  expect(screen.queryByRole('tab', { name: 'Opened' })).toBeNull();
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  expect(screen.getByRole('tab', { name: 'Opened' })).toHaveAttribute('aria-selected', 'true');
});

it('ticket 1265: the layout is remembered per chat (a draft: its project) and survives a reload (localStorage)', () => {
  const views = { files: <p>files view</p>, diff: <p>diff view</p> };
  const { store, unmount } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
  unmount();
  const saved = JSON.parse(localStorage.getItem(PANES.storageKey) ?? '{}') as Record<string, unknown>;
  expect(parseLayout(saved['project:p1']).columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['files', 'diff']);
});

it('ticket 1265: dropZone picks the edge within the edge share, else the middle', () => {
  const r = { left: 0, top: 0, width: 100, height: 100 };
  expect(dropZone(r, 5, 50)).toBe('left');
  expect(dropZone(r, 95, 50)).toBe('right');
  expect(dropZone(r, 50, 5)).toBe('top');
  expect(dropZone(r, 50, 95)).toBe('bottom');
  expect(dropZone(r, 50, 50)).toBe('center');
});

it('owner 21 Nov: panes belong to a chat; switching chats shows that chat\'s own panes, or none', () => {
  const twoChats = {
    ...inProject, activeSessionByProject: { p1: 'a' },
    sessions: { a: makeSession({ id: 'a', projectId: 'p1' }), b: makeSession({ id: 'b', projectId: 'p1' }) },
    rightPanel: { open: true, tab: 'browser' as const },
  };
  const views = { browser: <p>browser view</p>, info: <p>details view</p> };
  const { store } = renderWithIdx(<><PanesFollowChat /><RightPanel views={views} /></>, { state: twoChats });
  expect(usePaneStore.getState().get('chat:a').columns).toHaveLength(1);
  // Chat b has no panes: the panel closes, and chat a keeps its browser for later.
  act(() => store.setState({ activeSessionByProject: { p1: 'b' } }));
  expect(store.getState().rightPanel.open).toBe(false);
  act(() => store.setState({ rightPanel: { open: true, tab: 'info' } }));
  expect(usePaneStore.getState().get('chat:b').columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['info']);
  // Back to a: its own browser comes back, not b's Details.
  act(() => store.setState({ activeSessionByProject: { p1: 'a' } }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'browser' });
  expect(usePaneStore.getState().get('chat:a').columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['browser']);
});

// ticket 1274 (real-app sweep 16): an empty Opened pane, restored from an older window, took a 420 px column and squeezed the chat.
it('an empty Opened pane holds no place beside other panes; it comes back where it was once something is opened', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [
    { id: 'c1', size: 0.4, stacks: [{ id: 's1', size: 1, tabs: ['info'], active: 'info' }] },
    { id: 'c2', size: 0.3, stacks: [{ id: 's2', size: 1, tabs: ['details'], active: 'details' }] },
    { id: 'c3', size: 0.3, stacks: [{ id: 's3', size: 1, tabs: ['diff'], active: 'diff' }] },
  ] }) } });
  const views = { info: <p>info view</p>, details: <p>opened view</p>, diff: <p>diff view</p> };
  // Restored at launch with Opened in front: that is not an ask.
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'details' } } });
  expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toEqual(['info view', 'diff view']);
  expect(screen.queryByRole('tab', { name: 'Opened' })).toBeNull();
  expect(usePaneStore.getState().get('chat:s1').columns).toHaveLength(3); // the saved place is kept
  act(() => { detailsMemory.open('s1', { kind: 'file', id: '/r/a.ts' }); });
  expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toContain('opened view');
  expect(screen.getByRole('tab', { name: 'Opened' })).toBeInTheDocument();
  expect(usePaneStore.getState().get('chat:s1').columns).toHaveLength(3);
});

it('an empty Opened pane still shows when it is the only pane, or when it was asked for', () => {
  resetDetailsMemoryForTests();
  const only = parseLayout({ columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['details'], active: 'details' }] }] });
  expect(withoutEmptyOpened(only)).toBe(only);
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [{ id: 'c1', size: 1, stacks: [{ id: 's1', size: 1, tabs: ['info'], active: 'info' }] }] }) } });
  const views = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'info' } } });
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  expect(screen.getAllByRole('tabpanel').map((p) => p.textContent)).toContain('opened view');
});

it('Opened alone and empty, restored from a saved layout, takes no column: the panel closes', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['details'], active: 'details' }] }] }) } });
  const views = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'details' } } });
  expect(store.getState().rightPanel.open).toBe(false);
});

it('a chat whose saved layout is Opened alone and empty comes back with the panel closed', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s2': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['details'], active: 'details' }] }] }) } });
  const views = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<><PanesFollowChat /><RightPanel views={views} /></>, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'info' as const } } });
  act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
  expect(store.getState().rightPanel.open).toBe(false);
});
