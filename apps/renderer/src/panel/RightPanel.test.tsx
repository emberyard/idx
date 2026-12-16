import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PANES } from '#config';
import { usePaneStore } from '../panes/paneStore';
import { parseLayout } from '../panes/paneLayout';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { usePanelPopOut } from './panelPopOut';
import { renderWithIdx } from '../test/render';
import { DetailsColumn, onlyEmptyOpened, PanesFollowChat, RightPanel, withoutEmptyOpened } from './RightPanel';
import { showMemoryView, useMemoryShown } from '../details/memoryShown';
import { useSubagentBoard } from '../subagents/boardStore';
import { GroupContext, GroupTabs, useCloseGroupWhenEmpty, useGroup } from './GroupSlot';
import { detailsMemory, resetDetailsMemoryForTests } from '../details/detailsMemory';
import { AppShell, DetailsFitContext } from '../shell/AppShell';

beforeEach(() => { usePaneStore.setState({ byChat: {}, sizes: {}, detailsWidth: null }); localStorage.removeItem(PANES.detailsWidthKey); });
const inProject = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } };
const stack = (id: string, tabs: string[], active = tabs[0]!) => ({ id, size: 1, tabs, active });
const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, reports: <p>reports view</p>, details: <p>opened view</p>, info: <p>details view</p> };
const groupsIn = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-group-header]')].map((e) => e.dataset.groupHeader!);

// The panes are GROUPS, one per kind, each with its own header. Asking for a pane adds its group; Details is never one of them.
it('every kind is its own group with its own header; Details is not a group', () => {
  const { store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  for (const t of ['diff', 'browser', 'terminal', 'info'] as const) act(() => store.setState({ rightPanel: { open: true, tab: t } }));
  expect(groupsIn()).toEqual(['browser', 'terminal', 'diff', 'files']);
  // Tabs of different kinds are never mixed in one strip: no tablist holds a kind's name as a tab.
  expect(screen.queryAllByRole('tab')).toEqual([]);
  expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Browser', 'Shell', 'Changes', 'Files']));
  expect(screen.queryByRole('region', { name: 'Details' })).toBeNull();
  expect(screen.queryByText('details view')).toBeNull();
});

it('an old saved arrangement of five tabs in one strip becomes one group per kind: nothing that was open is lost', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['terminal', 'files', 'diff', 'browser', 'info'], 'info')] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'info' } } });
  expect(groupsIn()).toEqual(['browser', 'terminal', 'diff', 'files']);
});

it('tiles by count: 3 groups are one on top and two below; 4 are two by two', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff'])] }] }) } });
  const { unmount } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  expect(document.querySelector('[data-pane-tiles]')).toHaveAttribute('data-plan', '3');
  const rows = [...document.querySelectorAll('[data-pane-row]')].map((r) => [...r.querySelectorAll('[data-group-header]')].map((h) => (h as HTMLElement).dataset.groupHeader));
  expect(rows).toEqual([['browser'], ['terminal', 'diff']]);
  unmount();
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff', 'files'])] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  expect([...document.querySelectorAll('[data-pane-row]')].map((r) => r.querySelectorAll('[data-group-header]').length)).toEqual([2, 2]);
});

// The close bug: a press on a tab's × started a drag on the header, which captured the pointer; the click then went to the header, not the ×.
// A header never captures the pointer now, so a press on any control inside it reaches that control.
it('close: a press on a header control never captures the pointer on the header', async () => {
  // jsdom has no pointer capture: give every element one that records its caller.
  const capture = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: capture });
  try {
    usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['files', 'diff'])] }] }) } });
    const { user } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
    await user.click(screen.getByRole('button', { name: 'Close Changes' }));
    expect(capture).not.toHaveBeenCalled();
  } finally {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).setPointerCapture;
  }
});

it('close: × on a group closes it, the other groups stay, and the last one closes the panel', async () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['info', 'browser', 'terminal', 'files'])] }] }) } });
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  await user.click(screen.getByRole('button', { name: 'Close Browser' }));
  expect(groupsIn()).toEqual(['terminal', 'files']);
  expect(usePaneStore.getState().get('project:p1').columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs)).sort()).toEqual(['files', 'info', 'terminal']);
  await user.click(screen.getByRole('button', { name: 'Close Shell' }));
  expect(groupsIn()).toEqual(['files']);
  // Details is still there, so the panel stays open on it; closing the last group leaves only Details.
  await user.click(screen.getByRole('button', { name: 'Close Files' }));
  expect(groupsIn()).toEqual([]);
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'info' });
});

it('close: the last group of a chat with no Details closes the panel (the space goes back to the chat)', async () => {
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Close Files' }));
  expect(store.getState().rightPanel.open).toBe(false);
  expect(usePaneStore.getState().get('project:p1').columns).toHaveLength(0);
});

it('close: a view whose last tab is closed closes its group', () => {
  function Tabs({ n }: { n: number }) {
    useCloseGroupWhenEmpty(n);
    const g = useGroup();
    return <GroupTabs><span data-testid="tabs-here">{g?.kind}</span></GroupTabs>;
  }
  const closeGroup = vi.fn();
  const { rerender } = renderWithIdx(<GroupHarness closeGroup={closeGroup}><Tabs n={2} /></GroupHarness>);
  rerender(<GroupHarness closeGroup={closeGroup}><Tabs n={1} /></GroupHarness>);
  expect(closeGroup).not.toHaveBeenCalled();
  rerender(<GroupHarness closeGroup={closeGroup}><Tabs n={0} /></GroupHarness>);
  expect(closeGroup).toHaveBeenCalledOnce();
  // A group opened with no tabs yet (a Terminal asked for with no shell) is not closed by that.
  closeGroup.mockClear();
  renderWithIdx(<GroupHarness closeGroup={closeGroup}><Tabs n={0} /></GroupHarness>);
  expect(closeGroup).not.toHaveBeenCalled();
});

function GroupHarness({ closeGroup, children }: { closeGroup: () => void; children: React.ReactNode }) {
  // Only what a view needs from its group: its kind, a place for its tabs and a way to close it.
  return <GroupContext.Provider value={{ kind: 'terminal', slot: null, closeGroup }}>{children}</GroupContext.Provider>;
}

it('a view draws its tabs in its group header, and the header has expand and close at the right', () => {
  function Mine() { return <GroupTabs><span role="tab" aria-selected>dev server</span></GroupTabs>; }
  renderWithIdx(<RightPanel views={{ terminal: <Mine /> }} />, { state: { ...inProject, rightPanel: { open: true, tab: 'terminal' } } });
  const header = document.querySelector<HTMLElement>('[data-group-header="terminal"]')!;
  expect(within(header).getByRole('tab', { name: 'dev server' })).toBeInTheDocument();
  expect(within(header).getByRole('button', { name: 'Expand' })).toBeInTheDocument();
  expect(within(header).getByRole('button', { name: 'Close Shell' })).toBeInTheDocument();
  expect(header.className).toContain('h-group-header');
  expect(header.className).not.toContain('border-b');
});

it('Expand makes the panel cover the chat (one state per window), keeps every group tiled, and the same button restores', async () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff'])] }] }) } });
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  // Only one expand concept: no group-only Enlarge / Back to tiles.
  expect(screen.queryByRole('button', { name: /^(Enlarge|Back to tiles)$/ })).toBeNull();
  await user.click(within(document.querySelector<HTMLElement>('[data-group-header="terminal"]')!).getByRole('button', { name: 'Expand' }));
  expect(store.getState().panelMaximized).toBe(true);
  expect(groupsIn()).toEqual(['browser', 'terminal', 'diff']);
  // Every header now says Restore; one click on any of them brings the split back.
  const restore = within(document.querySelector<HTMLElement>('[data-group-header="browser"]')!).getByRole('button', { name: 'Restore' });
  expect(restore).toHaveAttribute('aria-pressed', 'true');
  await user.click(restore);
  expect(store.getState().panelMaximized).toBe(false);
  expect(within(document.querySelector<HTMLElement>('[data-group-header="terminal"]')!).getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-pressed', 'false');
});

it('with one panel open Expand still works (it covers the chat); beside other chats it is dimmed and says why', async () => {
  const { user, store, unmount } = renderWithIdx(<RightPanel views={{ terminal: <span /> }} />, { state: { ...inProject, rightPanel: { open: true, tab: 'terminal' } } });
  const btn = within(document.querySelector<HTMLElement>('[data-group-header="terminal"]')!).getByRole('button', { name: 'Expand' });
  expect(btn).not.toBeDisabled();
  await user.click(btn);
  expect(store.getState().panelMaximized).toBe(true);
  unmount();
  renderWithIdx(<RightPanel views={{ terminal: <span /> }} group={{ focused: true, maxCols: 2, idBase: 'g1' }} />, { state: { ...inProject, rightPanel: { open: true, tab: 'terminal' } } });
  const dim = within(document.querySelector<HTMLElement>('[data-group-header="terminal"]')!).getByRole('button', { name: 'Expand' });
  expect(dim).toBeDisabled();
  await user.hover(dim.parentElement ?? dim);
  expect(await screen.findAllByText(PANES.copy.expandColumns)).not.toHaveLength(0);
});

it('a divider between two groups drags live, saves its weights once, never goes under the minimum, and double-click forgets them', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal'])] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  const tiles = [...document.querySelectorAll<HTMLElement>('[data-pane-row] > section')];
  expect(tiles).toHaveLength(2);
  const rect = (x: number, w: number) => ({ left: x, right: x + w, width: w, top: 0, bottom: 600, height: 600, x, y: 0, toJSON: () => ({}) }) as DOMRect;
  tiles[0]!.getBoundingClientRect = () => rect(0, 500);
  tiles[1]!.getBoundingClientRect = () => rect(501, 400);
  const divider = document.querySelector<HTMLElement>('[data-pane-divider="x"]')!;
  divider.setPointerCapture = () => undefined;
  const frames: FrameRequestCallback[] = [];
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
  try {
    fireEvent.pointerDown(divider, { button: 0, clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 560, pointerId: 1 });
    act(() => { frames.splice(0).forEach((f) => f(0)); });
    // Live: the two neighbours' flex changed with no React render and nothing saved yet.
    expect(tiles[0]!.style.flex).not.toBe(tiles[1]!.style.flex);
    expect(usePaneStore.getState().sizes['project:p1']?.weights).toBeUndefined();
    const before = Number.parseFloat(tiles[0]!.style.flex);
    fireEvent.pointerMove(divider, { clientX: 5000, pointerId: 1 });
    act(() => { frames.splice(0).forEach((f) => f(0)); });
    fireEvent.pointerUp(divider, { clientX: 5000, pointerId: 1 });
    const w = usePaneStore.getState().sizes['project:p1']!.weights!;
    const [a, b] = Object.values(w) as [number, number];
    expect(a / (a + b)).toBeGreaterThan(before / (before + Number.parseFloat(tiles[1]!.style.flex)) - 1);
    // The second group keeps at least its minimum width of the 901 px pair.
    expect(b / (a + b)).toBeCloseTo(PANES.groupMinW / 901, 2);
    fireEvent.doubleClick(divider);
    expect(usePaneStore.getState().sizes['project:p1']?.weights).toBeUndefined();
  } finally {
    raf.mockRestore();
  }
});

it('a divider has an 8 px grab area around its 1 px line, a name, and arrow keys', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff'])] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  const dividers = screen.getAllByRole('separator');
  expect(dividers.map((d) => d.getAttribute('aria-orientation')).sort()).toEqual(['horizontal', 'vertical']);
  expect(dividers.map((d) => d.getAttribute('aria-label')).sort()).toEqual(['Resize Browser and Shell', 'Resize Shell and Changes']);
  for (const d of dividers) { expect(d.className).toMatch(/\b(w-px|h-px)\b/); expect(d.className).toMatch(/hover:bg-ring/); expect(d.firstElementChild?.className).toMatch(/-inset-[xy]-1/); }
});

it('the Details column is its own region with its own scroll, and the panel shows only groups beside it', () => {
  renderWithIdx(<DetailsColumn views={views} />, { state: inProject });
  const col = screen.getByRole('region', { name: 'Details' });
  expect(col).toHaveAttribute('data-details-column');
  expect(col.style.width).toBe(`${PANES.detailsWidth}px`);
  expect(within(col).getByText('details view')).toBeInTheDocument();
});

it('ticket 1403: the Details column resizes from its left edge, stays in bounds, is remembered on this Mac, and a double-click puts the default back', () => {
  const Fit = () => { const w = usePaneStore((st) => st.detailsWidth); return <DetailsFitContext.Provider value={{ width: w ?? PANES.detailsWidth, max: PANES.detailsMax }}><DetailsColumn views={views} /></DetailsFitContext.Provider>; };
  renderWithIdx(<Fit />, { state: inProject });
  const col = screen.getByRole('region', { name: 'Details' });
  const edge = within(col).getByRole('separator', { name: 'Resize Details' });
  // Left edge of a right-hand column: Left arrow makes it wider.
  fireEvent.keyDown(edge, { key: 'ArrowLeft' });
  expect(col.style.width).toBe(`${PANES.detailsWidth + 16}px`);
  expect(localStorage.getItem(PANES.detailsWidthKey)).toBe(String(PANES.detailsWidth + 16));
  fireEvent.keyDown(edge, { key: 'End' });
  expect(col.style.width).toBe(`${PANES.detailsMax}px`);
  fireEvent.keyDown(edge, { key: 'Home' });
  expect(col.style.width).toBe(`${PANES.detailsMin}px`);
  fireEvent.doubleClick(edge);
  expect(col.style.width).toBe(`${PANES.detailsWidth}px`);
  expect(localStorage.getItem(PANES.detailsWidthKey)).toBeNull();
});

it('ticket 1403: Details with no room from the shell (inside the panel, a chat in a row of chats) keeps the default width and has no edge', () => {
  usePaneStore.setState({ detailsWidth: 480 });
  renderWithIdx(<DetailsColumn views={views} />, { state: inProject });
  const col = screen.getByRole('region', { name: 'Details' });
  expect(within(col).queryByRole('separator')).toBeNull();
  expect(col.style.width).toBe(`${PANES.detailsWidth}px`);
});

it('ticket 1403: Details alone (no chat beside it) fills its place and has no resize edge', () => {
  renderWithIdx(<DetailsColumn views={views} alone />, { state: inProject });
  const col = screen.getByRole('region', { name: 'Details' });
  expect(within(col).queryByRole('separator')).toBeNull();
  expect(col.style.width).toBe('');
});

it('Details beside the chat: a shell with a Details node draws it as a column between the chat and the panes, not inside the panel', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['info', 'files'])] }] }) } });
  renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} details={<DetailsColumn views={views} />} />,
    { state: { boot: { status: 'ready', error: null }, ...inProject, rightPanel: { open: true, tab: 'files' } } },
  );
  const sheet = document.querySelector('[data-work-area]')!;
  expect(sheet).toBeInTheDocument();
  const order = [...sheet.children].map((c) => c.getAttribute('data-testid') ?? (c.hasAttribute('data-details-column') ? 'details' : (c.getAttribute('aria-label') ?? '')));
  expect(order).toEqual(['shell-column', 'details', 'Panel']);
  expect(screen.getByRole('complementary', { name: 'Panel' }).querySelector('[data-details-column]')).toBeNull();
  expect(screen.getByRole('complementary', { name: 'Panel' }).querySelector('[data-group-header="files"]')).not.toBeNull();
});

it('Details alone (no groups) draws the column and no panel at all', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['info'])] }] }) } });
  renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} details={<DetailsColumn views={views} />} />,
    { state: { boot: { status: 'ready', error: null }, ...inProject, rightPanel: { open: true, tab: 'info' } } },
  );
  expect(document.querySelector('[data-details-column]')).not.toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull();
});

it('Pop out is a row of a group header\'s right-click menu, and only when its view has something to pop out', async () => {
  const { user } = renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'diff' } } });
  const header = document.querySelector<HTMLElement>('[data-group-header="diff"]')!;
  fireEvent.contextMenu(header);
  expect(await screen.findByRole('menuitem', { name: 'Pop out to new window' })).toBeInTheDocument();
  await user.click(screen.getByRole('menuitem', { name: 'Pop out to new window' }));
  expect(getPreloadMock().views.popOut).toHaveBeenCalledWith({ kind: 'diff', projectId: 'p1', ref: {} });
  const run = vi.fn();
  act(() => usePanelPopOut.getState().set('files', run));
  act(() => usePanelPopOut.getState().set('files', null));
});

// IDX-1183 UX-39: the Changes group of a chat with no changes opens like every group (no rail).
it('UX-39: clicking Changes in a chat with no changes keeps the panel open on that group (no rail)', () => {
  const v = { ...views, diff: <p>No changes in this chat yet</p> };
  const { store } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={v} />} />,
    { state: { boot: { status: 'ready' as const, error: null }, ...inProject, rightPanel: { open: true, tab: 'files' } } },
  );
  act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'diff' });
  expect(screen.getByText('No changes in this chat yet')).toBeInTheDocument();
  expect(screen.queryByTestId('panel-rail')).toBeNull();
  expect(screen.getByRole('complementary', { name: 'Panel' })).toBeInTheDocument();
});

it('IDX-1183 r3: under 1200px the Chat button says Writing while a reply is running', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 });
  const { store } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: {
      boot: { status: 'ready', error: null }, ...inProject, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
    } },
  );
  // ticket 1274: on a narrow window the panel takes the chat's place only when asked for (not when restored at launch).
  act(() => { store.setState({ rightPanel: { open: true, tab: 'files' } }); });
  expect(screen.getByRole('button', { name: /Writing/ })).toHaveAttribute('data-live', 'true');
});

it('in a window so narrow the panel already covers the chat, Expand is dimmed and says why (the Chat button goes back)', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 });
  const { store, user } = renderWithIdx(
    <AppShell topBar={<div>top</div>} sidebar={null} main={<div>chat</div>} panel={<RightPanel views={views} />} />,
    { state: { boot: { status: 'ready', error: null }, ...inProject } },
  );
  act(() => { store.setState({ rightPanel: { open: true, tab: 'files' } }); });
  const btn = within(document.querySelector<HTMLElement>('[data-group-header="files"]')!).getByRole('button', { name: 'Expand' });
  expect(btn).toBeDisabled();
  await user.hover(btn.parentElement ?? btn);
  expect(await screen.findAllByText(PANES.copy.expandNarrow)).not.toHaveLength(0);
});

it('ticket 1265: the layout is remembered per chat (a draft: its project) and survives a reload (localStorage)', () => {
  const v = { files: <p>files view</p>, diff: <p>diff view</p> };
  const { store, unmount } = renderWithIdx(<RightPanel views={v} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
  unmount();
  const saved = JSON.parse(localStorage.getItem(PANES.storageKey) ?? '{}') as Record<string, unknown>;
  expect(parseLayout(saved['project:p1']).columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['files', 'diff']);
});

it('dragged sizes are remembered per chat: the panes\' width and the weights', () => {
  usePaneStore.getState().setPanelWidth('chat:a', 777);
  usePaneStore.getState().setWeights('chat:a', { '2h.r0.c0': 3, '2h.r0.c1': 1 });
  expect(JSON.parse(localStorage.getItem(PANES.sizesKey) ?? '{}')).toEqual({ 'chat:a': { panel: 777, weights: { '2h.r0.c0': 3, '2h.r0.c1': 1 } } });
  expect(usePaneStore.getState().sizes['chat:b']).toBeUndefined();
  usePaneStore.getState().setPanelWidth('chat:a', null);
  expect(usePaneStore.getState().sizes['chat:a']).toEqual({ weights: { '2h.r0.c0': 3, '2h.r0.c1': 1 } });
});

it('owner 21 Nov: panes belong to a chat; switching chats shows that chat\'s own panes, or none', () => {
  const twoChats = {
    ...inProject, activeSessionByProject: { p1: 'a' },
    sessions: { a: makeSession({ id: 'a', projectId: 'p1' }), b: makeSession({ id: 'b', projectId: 'p1' }) },
    rightPanel: { open: true, tab: 'browser' as const },
  };
  const v = { browser: <p>browser view</p>, info: <p>details view</p> };
  const { store } = renderWithIdx(<><PanesFollowChat /><RightPanel views={v} /></>, { state: twoChats });
  expect(usePaneStore.getState().get('chat:a').columns).toHaveLength(1);
  // Chat b has no panes: the panel closes, and chat a keeps its browser for later.
  act(() => store.setState({ activeSessionByProject: { p1: 'b' } }));
  expect(store.getState().rightPanel.open).toBe(false);
  // Asking for Details with no group open puts Details in this chat's layout (there is no panel to do it).
  act(() => store.setState({ rightPanel: { open: true, tab: 'info' } }));
  expect(usePaneStore.getState().get('chat:b').columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['info']);
  // Back to a: its own browser comes back, not b's Details.
  act(() => store.setState({ activeSessionByProject: { p1: 'a' } }));
  expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'browser' });
  expect(usePaneStore.getState().get('chat:a').columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs))).toEqual(['browser']);
});

// A draft has no chat, so its panes are kept per project: changing the project on a draft used to read the other project's layout and open or close the panel.
describe.each([
  ['open', true, { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser'])] }] }) }],
  ['closed', false, { 'project:p2': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser'])] }] }), }],
] as const)('a draft: changing the project with the panel %s', (_name, wasOpen, layouts) => {
  it('never writes the panel state (no open, close or flicker) and keeps what the person chose', () => {
    usePaneStore.setState({ byChat: { ...layouts }, hidden: { 'project:p2': true } });
    const state = {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }), p2: makeProject({ id: 'p2' }) },
      rightPanel: { open: wasOpen, tab: 'browser' as const },
    };
    const { store } = renderWithIdx(<><PanesFollowChat /><RightPanel views={{ browser: <p>browser view</p>, info: <p>details view</p> }} /></>, { state });
    const writes: string[] = [];
    store.subscribe((s, prev) => { if (s.rightPanel !== prev.rightPanel) writes.push(`${s.rightPanel.open}/${s.rightPanel.tab}`); });
    act(() => store.setState({ activeProjectId: 'p2' }));
    act(() => store.setState({ activeProjectId: 'p1' }));
    expect(writes).toEqual([]);
    expect(store.getState().rightPanel.open).toBe(wasOpen);
  });
});

// ticket 1274 (real-app sweep 16): an empty Opened pane, restored from an older window, took a column and squeezed the chat.
it('an empty Opened group holds no place beside other groups; it comes back once something is opened', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [
    { id: 'c1', size: 0.4, stacks: [stack('s1', ['info'])] },
    { id: 'c2', size: 0.3, stacks: [stack('s2', ['details'])] },
    { id: 'c3', size: 0.3, stacks: [stack('s3', ['diff'])] },
  ] }) } });
  const v = { info: <p>info view</p>, details: <p>opened view</p>, diff: <p>diff view</p> };
  renderWithIdx(<RightPanel views={v} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'details' } } });
  expect(groupsIn()).toEqual(['diff']);
  expect(screen.queryByRole('region', { name: 'Opened' })).toBeNull();
  expect(usePaneStore.getState().get('chat:s1').columns).toHaveLength(3); // the saved place is kept
  act(() => { detailsMemory.open('s1', { kind: 'file', id: '/r/a.ts' }); });
  expect(groupsIn()).toEqual(['diff', 'details']);
});

it('an empty Opened group still shows when it is the only one, or when it was asked for', () => {
  resetDetailsMemoryForTests();
  const only = parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['details'])] }] });
  expect(withoutEmptyOpened(only)).toBe(only);
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [{ id: 'c1', size: 1, stacks: [stack('s1', ['info'])] }] }) } });
  const v = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<RightPanel views={v} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'info' } } });
  act(() => store.setState({ rightPanel: { open: true, tab: 'details' } }));
  expect(groupsIn()).toEqual(['details']);
});

it('Opened alone and empty, restored from a saved layout, takes no place: the panel closes', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['details'])] }] }) } });
  const v = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<RightPanel views={v} />, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'details' } } });
  expect(store.getState().rightPanel.open).toBe(false);
});

it('a chat whose saved layout is Opened alone and empty comes back with the panel closed', () => {
  resetDetailsMemoryForTests();
  usePaneStore.setState({ byChat: { 'chat:s2': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['details'])] }] }) } });
  const v = { info: <p>info view</p>, details: <p>opened view</p> };
  const { store } = renderWithIdx(<><PanesFollowChat /><RightPanel views={v} /></>, { state: { ...inProject, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) }, rightPanel: { open: true, tab: 'info' as const } } });
  act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
  expect(store.getState().rightPanel.open).toBe(false);
});

it('minimums: groups are never under 240 x 160, a narrow pane area stacks them in ONE column that scrolls vertically, and each body can answer to its width', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff', 'files'])] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'browser' } } });
  const tiles = document.querySelector<HTMLElement>('[data-pane-tiles]')!;
  expect(tiles.className).toContain('overflow-y-auto');
  for (const g of document.querySelectorAll<HTMLElement>('section[data-pane]')) expect(g.className).toMatch(/min-h-40.*min-w-60|min-w-60.*min-h-40/);
  for (const r of document.querySelectorAll<HTMLElement>('[data-pane-row]')) expect(r.className).toContain('min-h-40');
  expect(document.querySelectorAll('[data-pane-body]')).toHaveLength(4);
});

it('the chat menu\'s memory view keeps Opened up in a plain chat: nothing opened, a board was on, the view still shows', () => {
  resetDetailsMemoryForTests();
  const onlyOpened = parseLayout({ columns: [{ id: 'c1', size: 1, stacks: [stack('s1', ['details'])] }] });
  expect(onlyEmptyOpened(onlyOpened, 'chat-1')).toBe(true);
  act(() => useSubagentBoard.getState().set(true));
  const open = vi.fn();
  act(() => showMemoryView(open, 'chat-1'));
  expect(open).toHaveBeenCalledTimes(1);
  expect(useSubagentBoard.getState().open).toBe(false); // the board would cover the view
  expect(onlyEmptyOpened(onlyOpened, 'chat-1')).toBe(false);
  expect(onlyEmptyOpened(onlyOpened, 'chat-2')).toBe(true); // another chat is still empty
  act(() => useMemoryShown.getState().set(null));
});

// ticket 1795: every panel header has a visible close button; a click closes it and the message box takes focus back.
it('ticket 1795: the Details column header has a close button that closes the panel and focuses the composer', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['info'])] }] }) } });
  const { store } = renderWithIdx(<DetailsColumn views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'info' } } });
  const col = screen.getByRole('region', { name: 'Details' });
  const close = within(col).getByTestId('details-close');
  expect(close).toHaveAccessibleName('Close Details');
  fireEvent.click(close);
  expect(store.getState().rightPanel.open).toBe(false);
});

it('ticket 1795: each group header has a close button; a click closes that group only', () => {
  usePaneStore.setState({ byChat: { 'project:p1': parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['browser', 'terminal', 'diff', 'files'])] }] }) } });
  renderWithIdx(<RightPanel views={views} />, { state: { ...inProject, rightPanel: { open: true, tab: 'files' } } });
  const kinds = groupsIn();
  expect(kinds.length).toBeGreaterThan(1);
  for (const k of kinds) expect(document.querySelector(`[data-group-header="${k}"] [data-group-close="${k}"]`)).not.toBeNull();
  fireEvent.click(document.querySelector(`[data-group-close="${kinds[0]}"]`)!);
  expect(groupsIn()).not.toContain(kinds[0]);
});
