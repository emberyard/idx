import { getPreloadMock as pm } from '../test/preloadMock';
import { act, createEvent, fireEvent, waitFor, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip } from './ProjectStrip';
import { PROJECT_CLOSE } from '#config';
import { useCloseConfirm } from './closeProjectConfirm';

/** ticket 108: a sandbox in the strip is a sandbox project (a quick chat never gets a tab). */
const mkp = (o: Parameters<typeof makeProject>[0] = {}) => makeProject({ quick: false, ...o });

const state = {
  windowProjectIds: ['p1', 'p2'],
  activeProjectId: 'p1',
  projects: { p1: mkp({ id: 'p1', name: 'idx', kind: 'repo' }), p2: mkp({ id: 'p2', name: 'sandbox-7' }) },
  sessions: { s: makeSession({ id: 's', projectId: 'p2', status: 'working' as const }) },
};

it('renders project tabs with active state; ticket 636: a working chat puts no spinner on its tab, a finished one no check', () => {
  renderWithIdx(<ProjectStrip />, { state: { ...state, sessions: { ...state.sessions, d: makeSession({ id: 'd', projectId: 'p1', status: 'done' as const }) },
    attention: [makeAttention({ sessionId: 'd', projectId: 'p1', kind: 'done' })] } });
  expect(screen.getByRole('tablist', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tablist').querySelectorAll('[data-glyph]:not([data-glyph="unread"])')).toHaveLength(0);
  // ticket 652: the finished, unread reply is the chat row's ink dot rolled up onto its tab (not a check); the working chat adds nothing.
  expect(screen.getByRole('tab', { name: /idx/ }).querySelector('[data-rollup="new_reply"] [data-glyph="unread"]')).not.toBeNull();
  expect(screen.getByRole('tab', { name: /sandbox-7/ }).querySelector('[data-glyph]')).toBeNull();
});
it('IDX-1000: one tab stop, and ArrowRight / End move which project is in front', () => {
  const { store } = renderWithIdx(<ProjectStrip />, { state });
  const idx = screen.getByRole('tab', { name: /idx/ });
  const box = screen.getByRole('tab', { name: /sandbox-7/ });
  expect(idx).toHaveAttribute('tabindex', '0');
  expect(box).toHaveAttribute('tabindex', '-1');
  idx.focus();
  fireEvent.keyDown(idx, { key: 'ArrowRight' });
  expect(store.getState().activeProjectId).toBe('p2');
  fireEvent.keyDown(screen.getByRole('tab', { name: /sandbox-7/ }), { key: 'Home' });
  expect(store.getState().activeProjectId).toBe('p1');
});
it('IDX-577: a tab whose project has chats waiting on you shows a dot named with the number (ticket 1160: no count badge)', () => {
  renderWithIdx(<ProjectStrip />, { state: { ...state, sessions: {
    a: makeSession({ id: 'a', projectId: 'p2', status: 'needs_you' as const }), b: makeSession({ id: 'b', projectId: 'p2', status: 'needs_you' as const }),
  }, attention: [makeAttention({ sessionId: 'a', projectId: 'p2', kind: 'permission' }), makeAttention({ sessionId: 'b', projectId: 'p2', kind: 'question' })] } });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  expect(within(tab).getByRole('img', { name: '2 need you' })).toBeInTheDocument();
  expect(within(tab).queryByText('2')).toBeNull(); // ticket 1160: a dot, no count badge
});
it('ticket 636: the tab mark is a quiet number (neutral, no amber shape) whatever the risk of the waiting request', () => {
  const cases = [['safe', 'needs-you-count'], ['caution', 'needs-you-count'], ['serious', 'needs-you-count']] as const;
  for (const [level, glyph] of cases) {
    const { unmount } = renderWithIdx(<ProjectStrip />, { state: { ...state,
      sessions: { a: makeSession({ id: 'a', projectId: 'p2', status: 'needs_you' as const }) },
      attention: [makeAttention({ sessionId: 'a', projectId: 'p2', kind: 'permission' })],
      permissions: { a: [makePermission({ id: 'x', sessionId: 'a', risk: { level, reason: 'r' } })] } } });
    const mark = within(screen.getByRole('tab', { name: /sandbox-7/ })).getByRole('img', { name: '1 needs you' });
    expect(mark, level).toHaveAttribute('data-glyph', glyph);
    expect(mark.innerHTML, level).not.toMatch(/warning|approval|error/);
    unmount();
  }
});
it('switches project on click', async () => {
  const { user, client } = renderWithIdx(<ProjectStrip />, { state });
  await user.click(screen.getByRole('tab', { name: /sandbox-7/ }));
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});
it('dragging a tab hands the drag to main (start → end; main decides tear-off)', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  const dt = { setData() {}, getData: () => 'p2', types: ['application/x-idx-project'], effectAllowed: '', dropEffect: 'none' };
  fireEvent.dragStart(tab, { dataTransfer: dt });
  expect(pm().drag.start).toHaveBeenCalledWith('p2');
  fireEvent.dragEnd(tab, { dataTransfer: dt, screenX: -500, screenY: -500 });
  expect(pm().drag.end).toHaveBeenCalled();
});
describe('IDX-600: one click on a project tab switches to it, even if the pointer wobbles', () => {
  // Real Chromium (measured with CDP mouse events): a draggable button loses its click as soon as the pointer moves about 4 px between
  // press and release; it fires dragstart and dragend instead. A trackpad press wobbles by that much, so a tab took two to four tries.
  const dt = { setData() {}, getData: () => 'p2', types: ['application/x-idx-project'], effectAllowed: '', dropEffect: 'none' };
  // jsdom has no DragEvent, so build a MouseEvent (it carries screenX / screenY) and give it the dataTransfer.
  const dnd = (el: Element, type: string, screenX: number) => fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, screenX, screenY: 40, clientX: screenX }), { dataTransfer: dt }));
  const wobble = (tab: HTMLElement, dx: number) => {
    dnd(tab, 'dragstart', 300);
    dnd(tab, 'drag', 300 + dx);
    dnd(tab, 'dragend', 300 + dx);
  };
  const opened = (client: { calls: Array<{ method: string; params?: unknown }> }) => client.calls.filter((c) => c.method === 'project.open');
  it('a press that turned into a 5 px drag still switches to the tab', () => {
    const { client } = renderWithIdx(<ProjectStrip />, { state });
    wobble(screen.getByRole('tab', { name: /sandbox-7/ }), 5);
    expect(opened(client)).toHaveLength(1);
  });
  it('a real drag (past the slop) reorders and does not switch', () => {
    const { client } = renderWithIdx(<ProjectStrip />, { state });
    wobble(screen.getByRole('tab', { name: /sandbox-7/ }), 80);
    expect(opened(client)).toHaveLength(0);
  });
  it('a wobble released over the strip does not rewrite the tab order', () => {
    const { client, store } = renderWithIdx(<ProjectStrip />, { state });
    const tab = screen.getByRole('tab', { name: /sandbox-7/ });
    dnd(tab, 'dragstart', 300);
    dnd(tab, 'drag', 303);
    dnd(screen.getByRole('tablist', { name: 'Projects' }), 'drop', 303);
    dnd(tab, 'dragend', 303);
    expect(pm().drag.drop).toHaveBeenCalled();
    expect(store.getState().nav.order.projects).toEqual([]); // no manual order was written
    expect(store.getState().nav.projectSort).toBeNull();
    expect(opened(client)).toHaveLength(1);
  });
});
it('drop on the strip reports the insertion index to main', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  fireEvent.dragOver(strip, { dataTransfer: dt, clientX: 5 });
  fireEvent.drop(strip, { dataTransfer: dt, clientX: 5 });
  // jsdom tabs have zero width, so the pointer lands after the last tab.
  expect(pm().drag.drop).toHaveBeenCalledWith(2);
});

const mixed = {
  windowProjectIds: ['s1', 'r1', 's2', 'r2', 'gone'],
  activeProjectId: 'r1',
  projects: {
    s1: mkp({ id: 's1', name: 'chat-one' }),
    r1: mkp({ id: 'r1', name: 'idx', kind: 'repo' as const }),
    s2: mkp({ id: 's2', name: 'Fix login bug' }),
    r2: mkp({ id: 'r2', name: 'site', kind: 'repo' as const }),
    gone: mkp({ id: 'gone', name: 'old chat', archived: true }),
  },
};
it('ticket 108: folders and sandbox projects share one strip in window order (sandbox icon), quick chats and archived ones never get a tab', () => {
  const withQuick = { ...mixed, windowProjectIds: [...mixed.windowProjectIds, 'q'], projects: { ...mixed.projects, q: makeProject({ id: 'q', name: 'a quick one' }) } };
  renderWithIdx(<ProjectStrip />, { state: withQuick });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const order = [...strip.children].map((el) => (el.getAttribute('role') === 'separator' ? '|' : el.textContent));
  expect(order).toEqual(['chat-one', 'idx', 'Fix login bug', 'site']);
  expect(screen.queryByRole('tab', { name: /old chat|a quick one/ })).toBeNull();
  const kinds = screen.getAllByRole('tab').map((t) => t.querySelector('svg')?.getAttribute('data-kind'));
  expect(kinds).toEqual(['sandbox', 'repo', 'sandbox', 'repo']);
});
it('no divider when the window holds only one kind', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(screen.queryByRole('separator')).toBeNull();
});
it('a drop maps the visual slot back to the window list index', () => {
  renderWithIdx(<ProjectStrip />, { state: mixed });
  const tabs = screen.getAllByRole('tab');
  // Visual order idx, site, chat-one, Fix login bug; give each a 100-wide rect.
  tabs.forEach((t, i) => { t.getBoundingClientRect = () => ({ left: i * 100, width: 100 }) as DOMRect; });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  // jsdom's DragEvent drops clientX from the init dict, so set it on the event itself.
  const dropAt = (x: number) => {
    const ev = createEvent.drop(strip, { dataTransfer: dt });
    Object.defineProperty(ev, 'clientX', { value: x });
    fireEvent(strip, ev);
  };
  dropAt(210); // before Fix login bug (window index 2)
  expect(pm().drag.drop).toHaveBeenLastCalledWith(2);
  dropAt(120); // before idx (window index 1)
  expect(pm().drag.drop).toHaveBeenLastCalledWith(1);
  dropAt(999); // after the last tab
  expect(pm().drag.drop).toHaveBeenLastCalledWith(5);
});

it('overflow: tabs ellipsize (no shrink-0), the strip scrolls with a hidden scrollbar, fades the hidden side, wheel scrolls sideways, active tab scrolled into view', () => {
  const seen: Element[] = [];
  const orig = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) { seen.push(this); };
  try {
    renderWithIdx(<ProjectStrip />, { state });
    const strip = screen.getByRole('tablist', { name: 'Projects' });
    expect(strip).toHaveClass('overflow-x-auto', 'scrollbar-none', 'edge-fade');
    const tab = screen.getByRole('tab', { name: /idx/ });
    expect(tab).not.toHaveClass('shrink-0');
    expect(tab).toHaveClass('min-w-(--tab-min)');
    // ticket 424: the whole tab item (its ⌄ and × too) is scrolled into view.
    expect(seen).toContain(tab.closest('[data-strip-item]'));
    // Fake an overflowing strip scrolled to the middle.
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 600 });
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 200 });
    fireEvent.wheel(strip, { deltaY: 120, deltaX: 0 });
    expect(strip.scrollLeft).toBe(120);
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute('data-fade', 'both');
    strip.scrollLeft = 0;
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute('data-fade', 'end');
  } finally {
    Element.prototype.scrollIntoView = orig;
  }
});
const menuFor = async (name: RegExp) => {
  fireEvent.contextMenu(screen.getByRole('tab', { name }));
  return screen.findByRole('menu', { name: 'Project tab' });
};
it('right-click → Rename project… edits the name in place; Enter saves through project.rename', async () => {
  const { user, client, store } = renderWithIdx(<ProjectStrip />, { state });
  await menuFor(/sandbox-7/);
  await user.click(screen.getByRole('menuitem', { name: 'Rename project…' }));
  const box = screen.getByRole('textbox', { name: 'Rename project' });
  expect(box).toHaveValue('sandbox-7');
  await user.keyboard('Landing page{Enter}');
  expect(client.calls).toContainEqual({ method: 'project.rename', params: { projectId: 'p2', name: 'Landing page' } });
  expect(store.getState().projects.p2?.name).toBe('Landing page');
  expect(screen.getByRole('tab', { name: /Landing page/ })).toHaveFocus();
});
it('Esc while renaming keeps the old name and sends nothing', async () => {
  const { user, client } = renderWithIdx(<ProjectStrip />, { state });
  await menuFor(/idx/);
  await user.click(screen.getByRole('menuitem', { name: 'Rename project…' }));
  expect(screen.getByRole('textbox', { name: 'Rename project' })).toHaveFocus();
  await user.keyboard('zzz{Escape}');
  expect(screen.getByRole('tab', { name: /idx/ })).toBeInTheDocument();
  expect(client.calls.some((c) => c.method === 'project.rename')).toBe(false);
});

it('Archive hides the tab (folder untouched), switches away from it, and Undo brings it back', async () => {
  const { useToasts } = await import('../ui/Toast');
  const { user, client, store } = renderWithIdx(<ProjectStrip />, { state });
  await menuFor(/^idx/);
  await user.click(screen.getByRole('menuitem', { name: /^Archive project/ }));
  expect(client.calls).toContainEqual({ method: 'project.archive', params: { projectId: 'p1' } });
  expect(screen.queryByRole('tab', { name: /^idx/ })).toBeNull();
  expect(store.getState().activeProjectId).toBe('p2');
  const t = useToasts.getState().items.at(-1);
  expect(t?.title).toBe('Archived “idx”');
  expect(t?.action?.label).toBe('Undo');
  t?.action?.onClick();
  await screen.findByRole('tab', { name: /^idx/ });
  expect(client.calls).toContainEqual({ method: 'project.open', params: { projectId: 'p1' } });
  expect(store.getState().activeProjectId).toBe('p1');
});

it('tab menu: Reveal in Finder, Open in editor and Open terminal here act on that project', async () => {
  const withPath = { ...state, projects: { ...state.projects, p2: mkp({ id: 'p2', name: 'sandbox-7', path: '/sb/seven' }) } };
  const { user, store } = renderWithIdx(<ProjectStrip />, { state: withPath });
  await menuFor(/sandbox-7/);
  // ticket 113: the same "Open in" group as every other place menu.
  await user.click(screen.getByRole('menuitem', { name: 'Open in' })); // ticket 204: the targets open in place
  await user.click(screen.getByRole('menuitem', { name: /^Finder/ }));
  expect(pm().revealInFinder).toHaveBeenCalledWith('/sb/seven');
  await menuFor(/sandbox-7/);
  await user.click(screen.getByRole('menuitem', { name: 'Open in' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Cursor/ }));
  expect(pm().openInEditor).toHaveBeenCalledWith('/sb/seven', 'cursor');
  await menuFor(/sandbox-7/);
  await user.click(screen.getByRole('menuitem', { name: 'Open terminal here' }));
  expect(store.getState().activeProjectId).toBe('p2');
  expect(store.getState().terminals.p2).toHaveLength(1);
  expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
});
it('ticket 108: Keep as project… and Discard are offered for sandboxes only; a folder project has Archive', async () => {
  const { user } = renderWithIdx(<ProjectStrip />, { state: mixed });
  await menuFor(/^idx/);
  expect(screen.queryByRole('menuitem', { name: /Move to a project/ })).toBeNull();
  expect(screen.getByRole('menuitem', { name: /^Archive project/ })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await menuFor(/chat-one/);
  expect(screen.getByRole('menuitem', { name: /^Discard sandbox/ })).toBeInTheDocument();
  await user.click(screen.getByRole('menuitem', { name: 'More' })); // ticket 639: under More ▸
  await user.click(screen.getByRole('menuitem', { name: /^Move to a project/ }));
  expect(pm().pickFolder).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'keep' }));
});

it('Move to … names other windows after their projects, not "Window 2"', async () => {
  const st = { ...state, projects: { ...state.projects, p3: mkp({ id: 'p3', name: 'site' }), p4: mkp({ id: 'p4', name: 'notes' }) } };
  const { user } = renderWithIdx(<ProjectStrip />, { state: { ...st, openByWindow: { w1: ['p1', 'p2'], w2: ['p3', 'p4'], w3: [] }, windowLocks: { w3: true } } });
  await menuFor(/sandbox-7/);
  await user.click(await screen.findByRole('menuitem', { name: 'Move to window' })); // ticket 639: one row, the windows inside
  await user.click(await screen.findByRole('menuitem', { name: 'Move to site, notes' }));
  expect(pm().moveProject).toHaveBeenCalledWith('p2', { kind: 'window', windowId: 'w2', index: Number.MAX_SAFE_INTEGER });
  await menuFor(/sandbox-7/);
  await user.click(await screen.findByRole('menuitem', { name: 'Move to window' }));
  // ticket 165: a locked window is listed too (with a lock; moving there asks to unlock).
  expect(await screen.findByRole('menuitem', { name: /Move to Window 3/ })).toBeInTheDocument();
});

it('the tab menu is keyboard-operable: Shift+F10 / the Menu key open it, arrows + Enter pick, Esc returns to the tab', async () => {
  const withPath = { ...state, projects: { ...state.projects, p2: mkp({ id: 'p2', name: 'sandbox-7', path: '/sb/seven' }) } };
  const { user, client } = renderWithIdx(<ProjectStrip />, { state: withPath });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  tab.focus();
  await user.keyboard('{Shift>}{F10}{/Shift}');
  const menu = await screen.findByRole('menu', { name: 'Project tab' });
  expect(menu).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(tab).toHaveFocus();
  fireEvent.keyDown(tab, { key: 'ContextMenu' });
  await screen.findByRole('menu', { name: 'Project tab' });
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}'); // New chat, Open in new window, Pin project
  await waitFor(() => expect(client.calls).toContainEqual({ method: 'project.setPinned', params: { projectId: 'p2', pinned: true } }));
});
it('Polish A: the × closes the tab without archiving it; middle-click does too (ticket 415: a project with a working chat asks once first)', async () => {
  const { user, client, store } = renderWithIdx(<ProjectStrip />, { state });
  // sandbox-7 has a working chat: the × asks (Cancel is the default), nothing closes until confirmed.
  await user.click(screen.getByRole('button', { name: 'Close sandbox-7' }));
  expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
  expect(useCloseConfirm.getState().pending?.projectId).toBe('p2');
  useCloseConfirm.getState().close();
  store.setState({ sessions: {} });
  await user.click(screen.getByRole('button', { name: 'Close sandbox-7' }));
  expect(store.getState().windowProjectIds).toEqual(['p1']);
  expect(client.calls.some((c) => c.method === 'project.archive')).toBe(false);
  fireEvent(screen.getByRole('tab', { name: /idx/ }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  expect(store.getState().windowProjectIds).toEqual([]);
  expect(store.getState().closedTabs.map((e) => (e.kind === 'tab' ? e.projectId : null))).toEqual(['p2', 'p1']);
});
it('ticket 415: the × has its own hit target and gap from the menu button, away from the icon (the drag handle); the tab body is the only middle-click area', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const close = screen.getByRole('button', { name: 'Close idx' });
  expect(close.style.width).toBe(`${PROJECT_CLOSE.hit}px`);
  const tab = screen.getByRole('tab', { name: /idx/ });
  expect(tab.contains(close)).toBe(false);
  expect(tab.querySelector('[data-place-icon], svg')).not.toBeNull();
  // The inactive tab's × is hidden until hover or focus.
  expect(screen.getByRole('button', { name: 'Close sandbox-7' }).className).toContain('invisible');
});
it('IDX-611: every tab has the same box: the same end slot and body padding active or not; the menu button and × sit over the slot and only visibility differs', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(PROJECT_CLOSE.endSlot).toBe(PROJECT_CLOSE.hit);
  const items = [...document.querySelectorAll<HTMLElement>('[data-strip-item]')];
  expect(items.length).toBeGreaterThan(1);
  for (const it of items) expect(it.style.paddingRight).toBe(`${PROJECT_CLOSE.endSlot}px`);
  const front = screen.getByRole('tab', { name: /idx/ });
  const back = screen.getByRole('tab', { name: /sandbox-7/ });
  const box = (el: HTMLElement) => el.className.split(' ').filter((c) => /^(p[lrxy]?-|min-w|max-w|gap-|size-|w-|h-|shrink|inline-flex)/.test(c)).sort().join(' ');
  expect(box(front)).toBe(box(back));
  const closeFront = screen.getByRole('button', { name: 'Close idx' });
  const closeBack = screen.getByRole('button', { name: 'Close sandbox-7' });
  for (const c of [closeFront, closeBack]) {
    // ticket 1164 (K2): the × is the kit IconButton inside a Tooltip anchor; the anchor is the absolutely placed box.
    expect(c.parentElement!.className).toContain('absolute');
    expect(c.parentElement!.className).toContain('right-0');
    expect(c.style.marginLeft).toBe('');
    expect(c.style.width).toBe(`${PROJECT_CLOSE.hit}px`);
    expect(c.style.height).toBe(`${PROJECT_CLOSE.hit}px`);
    expect(c.className).not.toMatch(/group-hover\/tab:(hidden|block|inline|w-|ml-|mr-)/);
  }
  expect(closeBack.className).toContain('group-hover/tab:visible');
  // The menu button: only the front tab has one, absolutely placed, so it takes no width; it keeps its label and menu popup.
  const menu = screen.getByRole('button', { name: 'idx: project actions' });
  expect(menu.className).toContain('absolute');
  expect(menu.getAttribute('aria-haspopup')).toBe('menu');
  expect(menu.style.right).toBe(`${PROJECT_CLOSE.hit + PROJECT_CLOSE.gap}px`);
  expect(screen.queryByRole('button', { name: 'sandbox-7: project actions' })).toBeNull();
  expect(front.contains(menu)).toBe(false);
});

it('ticket 803: resting on a tab reads that project and its neighbour; leaving before the wait does not', async () => {
  const { client } = renderWithIdx(<ProjectStrip />, { state });
  const item = document.querySelector('[data-strip-item="p2"]')!;
  fireEvent.mouseEnter(item);
  fireEvent.mouseLeave(item);
  await new Promise((r) => setTimeout(r, 200));
  expect(client.calls.filter((c) => c.method === 'session.list' || c.method === 'session.messages')).toEqual([]);
  fireEvent.mouseEnter(item);
  await waitFor(() => expect(client.calls.some((c) => c.method === 'session.list' && (c.params as { projectId?: string }).projectId === 'p2')).toBe(true));
  expect(client.calls.some((c) => c.method === 'session.list' && (c.params as { projectId?: string }).projectId === 'p1')).toBe(true);
  expect(client.calls.some((c) => c.method === 'project.open' || c.method === 'session.create')).toBe(false);
});
it('IDX-611: bringing another tab to the front changes no tab box (same classes and padding on each item before and after)', async () => {
  const { store } = renderWithIdx(<ProjectStrip />, { state });
  const snap = () => [...document.querySelectorAll<HTMLElement>('[data-strip-item]')].map((it) => [it.dataset.stripItem, it.style.paddingRight, it.querySelector<HTMLElement>('[role=tab]')!.className.replace(/text-\S+|hover:\S+/g, '').replace(/\s+/g, ' ').trim()]);
  const before = snap();
  await act(async () => { store.setState({ activeProjectId: 'p2' }); });
  expect(screen.getByRole('tab', { name: /sandbox-7/ }).getAttribute('aria-selected')).toBe('true');
  expect(snap()).toEqual(before);
});

describe('ticket 90: "N more" menu for tabs out of view', () => {
  const many = {
    windowProjectIds: ['a', 'b', 'c', 'd', 'e'],
    activeProjectId: 'a',
    projects: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((id) => [id, mkp({ id, name: `proj-${id}`, kind: 'repo' as const })])),
  };
  /** Lays the strip out in jsdom: a 300px box, 100px tabs side by side, shifted by the strip's scrollLeft. */
  const layout = (strip: HTMLElement, width = 300) => {
    const rect = (left: number, w: number) => ({ left, right: left + w, width: w, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    strip.getBoundingClientRect = () => rect(0, width);
    screen.getAllByRole('tab').forEach((t, i) => { t.getBoundingClientRect = () => rect(i * 100 - strip.scrollLeft, 100); });
  };

  it('lists only the tabs that are not fully visible; picking one opens it and scrolls it into view', async () => {
    const seen: Element[] = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this); };
    try {
      const { user, client } = renderWithIdx(<ProjectStrip />, { state: many });
      // Nothing overflows in jsdom's zero-size layout: no button.
      expect(screen.queryByRole('button', { name: /More project tabs/ })).toBeNull();
      const strip = screen.getByRole('tablist', { name: 'Projects' });
      layout(strip);
      fireEvent.scroll(strip);
      const more = await screen.findByRole('button', { name: 'More project tabs: 2 more' });
      expect(more).toHaveTextContent('2 more');
      expect(more).toHaveAttribute('aria-haspopup', 'menu');
      expect(more).toHaveClass('app-no-drag');
      await user.click(more);
      const menu = await screen.findByRole('menu', { name: 'More project tabs' });
      expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['proj-d', 'proj-e']);
      await user.click(within(menu).getByRole('menuitem', { name: 'proj-e' }));
      expect(client.calls).toContainEqual(expect.objectContaining({ method: 'project.open', params: expect.objectContaining({ projectId: 'e' }) }));
      expect(seen).toContain(screen.getByRole('tab', { name: /proj-e/ }).closest('[data-strip-item]'));
      // Scrolled to the end: now the first two are out of view (a partly clipped one counts).
      strip.scrollLeft = 220;
      layout(strip);
      fireEvent.scroll(strip);
      expect(await screen.findByRole('button', { name: 'More project tabs: 3 more' })).toBeInTheDocument();
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });

  it('keyboard: Enter opens the menu, arrows move, Enter picks', async () => {
    const { user, client } = renderWithIdx(<ProjectStrip />, { state: many });
    const strip = screen.getByRole('tablist', { name: 'Projects' });
    layout(strip);
    fireEvent.scroll(strip);
    (await screen.findByRole('button', { name: /More project tabs/ })).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'More project tabs' });
    await user.keyboard('{ArrowDown}{Enter}');
    expect(client.calls).toContainEqual(expect.objectContaining({ method: 'project.open', params: expect.objectContaining({ projectId: 'e' }) }));
  });

  it('recomputes on resize (ResizeObserver): a wider strip shows every tab and drops the button', async () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ProjectStrip />, { state: many });
      const strip = screen.getByRole('tablist', { name: 'Projects' });
      layout(strip, 300);
      ro.resizeAll(300);
      expect(await screen.findByRole('button', { name: 'More project tabs: 2 more' })).toBeInTheDocument();
      layout(strip, 600);
      ro.resizeAll(600);
      await waitFor(() => expect(screen.queryByRole('button', { name: /More project tabs/ })).toBeNull());
    } finally {
      ro.restore();
    }
  });

  it('never loops on its own button: the strip width depends on the button (the live 15-tab blank window)', async () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error); };
    window.addEventListener('error', onError);
    try {
      renderWithIdx(<ProjectStrip />, { state: many });
      const strip = screen.getByRole('tablist', { name: 'Projects' });
      const rect = (left: number, w: number) => ({ left, right: left + w, width: w, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
      // Worst case feedback: with the button the strip is wide enough for every tab, without it two tabs are clipped.
      strip.getBoundingClientRect = () => rect(0, screen.queryByRole('button', { name: /More project tabs/ }) ? 500 : 300);
      screen.getAllByRole('tab').forEach((t, i) => { t.getBoundingClientRect = () => rect(i * 100, 100); });
      for (let i = 0; i < 6; i++) { fireEvent.scroll(strip); await new Promise((r) => setTimeout(r, 20)); }
      expect(screen.getByRole('tablist', { name: 'Projects' })).toBeInTheDocument(); // still rendered, no update-depth crash
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener('error', onError);
    }
  });
});

it('ticket 415: Close project in the tab menu is its own group at the end (never first, never beside Rename), plain not danger', async () => {
  const { user } = renderWithIdx(<ProjectStrip />, { state });
  fireEvent.contextMenu(screen.getByRole('tab', { name: /sandbox-7/ }));
  const menu = await screen.findByRole('menu', { name: 'Project tab' });
  const items = within(menu).getAllByRole('menuitem').map((m) => m.textContent ?? '');
  const at = items.findIndex((t) => t.startsWith('Close project'));
  // ticket 639: the end group is Close, then Archive (Discard for a sandbox), last; no row is red there (both are undone).
  expect(at).toBe(items.length - 2);
  expect(items.at(-1)).toMatch(/^(Archive project|Discard sandbox)/);
  expect(within(menu).getByRole('menuitem', { name: /^(Archive project|Discard sandbox)/ }).className).not.toMatch(/destructive|danger/);
  expect(items[0]).not.toMatch(/^Close/);
  expect(items.findIndex((t) => t.startsWith('Rename'))).toBeLessThan(at - 2);
  const sep = menu.querySelectorAll('[role="separator"]');
  expect(sep.length).toBeGreaterThan(0);
  expect(within(menu).getByRole('menuitem', { name: /^Close project/ }).className).not.toMatch(/destructive|danger/);
  await user.keyboard('{Escape}');
});

it('IDX-631: a tab\'s hover text is its name and its folder, not a sentence about tabs', () => {
  renderWithIdx(<ProjectStrip />, { state: { ...state, projects: { ...state.projects, p1: mkp({ id: 'p1', name: 'idx', kind: 'repo', path: '/Users/me/code/idx' }) } } });
  expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('title', 'idx\n…/code/idx');
});

describe('ticket 638 (panels audit F8): slot numbers show only while ⌘ is held', () => {
  const three = { ...state, windowProjectIds: ['p1', 'p2', 'p3'], projects: { ...state.projects, p3: mkp({ id: 'p3', name: 'docs', pinned: true }) } };
  const slots = () => [...document.querySelectorAll<HTMLElement>('[data-strip-slot]')].map((s) => s.textContent);
  it('nothing at rest; after holding ⌘ alone each tab shows its number in strip order (pinned first); release hides them', async () => {
    renderWithIdx(<ProjectStrip />, { state: three });
    expect(slots()).toEqual([]);
    fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    expect(slots()).toEqual([]); // not before the hold delay
    await waitFor(() => expect(slots()).toEqual(['1', '2', '3']));
    // The pinned project is first in the strip and is slot 1.
    expect(document.querySelector('[data-strip-tab="p3"] [data-strip-slot="1"]')).not.toBeNull();
    fireEvent.keyUp(window, { key: 'Meta' });
    expect(slots()).toEqual([]);
  });
  it('a ⌘ chord (⌘C) is a shortcut, not a look: the numbers never show', async () => {
    renderWithIdx(<ProjectStrip />, { state: three });
    fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    fireEvent.keyDown(window, { key: 'c', metaKey: true });
    await new Promise((r) => setTimeout(r, 400));
    expect(slots()).toEqual([]);
  });
  it('a click on a tab switches without a ⌘-number tip, but still counts toward Learn these next', async () => {
    const { useToasts } = await import('../ui/Toast');
    const { useLearn } = await import('../keys/learnStore');
    const { EMPTY_LEARN } = await import('../keys/hintEngine');
    useToasts.setState({ items: [] });
    useLearn.setState({ state: EMPTY_LEARN });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      renderWithIdx(<ProjectStrip />, { state: three });
      for (let n = 0; n < 4; n++) { vi.setSystemTime(Date.now() + 5_000); fireEvent.click(screen.getByRole('tab', { name: n % 2 ? /idx/ : /sandbox-7/ })); }
    } finally { vi.useRealTimers(); }
    expect(useToasts.getState().items).toEqual([]);
    expect(useLearn.getState().state.clicks['project.switch']).toBeGreaterThanOrEqual(3);
  });
});

describe('IDX-755: Bypass is the composer chip only (no shield on the project tab)', () => {
  it('a project that starts chats in Bypass does not repeat it on the tab', async () => {
    const { usePrefs, DEFAULT_PREFS } = await import('../theme/prefs');
    usePrefs.setState({ ...DEFAULT_PREFS, modeByProject: { p2: 'bypass' }, bypassConfirmed: { p2: true } });
    renderWithIdx(<ProjectStrip />, { state });
    expect(screen.getByRole('tablist').querySelectorAll('[data-tab-mode]')).toHaveLength(0);
    expect(screen.getByRole('tab', { name: /sandbox-7/ }).textContent).not.toMatch(/Bypass/);
    usePrefs.setState({ ...DEFAULT_PREFS });
  });

  it('no mark when every new chat starts in Bypass anyway (the mode does not differ, as in the sidebar)', async () => {
    const { usePrefs, DEFAULT_PREFS } = await import('../theme/prefs');
    usePrefs.setState({ ...DEFAULT_PREFS, alwaysBypass: true });
    renderWithIdx(<ProjectStrip />, { state });
    expect(screen.getByRole('tablist').querySelectorAll('[data-tab-mode]')).toHaveLength(0);
    usePrefs.setState({ ...DEFAULT_PREFS });
  });
});
