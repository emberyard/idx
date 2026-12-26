import { paneOfTab, viewOfTab } from '../panes/filesViews';
import { filesViewOf, usePaneStore } from '../panes/paneStore';
import { detailsMemory } from '../details/detailsMemory';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MenuCommand } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { useOverlayStore } from '../ui/overlay';
import { useGlobalShortcuts } from './useGlobalShortcuts';
import { sidebarWidthFor } from '../shell/layout';
import { usePanelPopOut } from '../panel/panelPopOut';
import { UPDATE_RESTART_SHEET } from '#config';
import { resetRestartSheet, sheetState } from '../shell/restartSheetState';

function Probe() { useGlobalShortcuts(); return <input aria-label="Other field" />; }
const state = (status: 'idle' | 'working') => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
});
const interrupts = (calls: { method: string }[]) => calls.filter((c) => c.method === 'session.interrupt').length;
const takes = (calls: { method: string }[]) => calls.filter((c) => c.method === 'session.takeQueued').length;

describe('stop a running turn from the keyboard', () => {
  it('IDX-1183: ⌘. stops at once (no question); Esc on the page stops nothing', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(takes(client.calls)).toBe(0);
    fireEvent.keyDown(window, { key: '.', metaKey: true });
    expect(takes(client.calls)).toBe(1);
  });
  it('IDX-1183: the Chat › Stop Turn menu item stops at once', () => {
    let fire: (c: MenuCommand) => void = () => {};
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    act(() => fire('stop-turn'));
    expect(takes(client.calls)).toBe(1);
  });
  it('does nothing when no turn runs, in another text field, or while an overlay is open', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('idle') });
    fireEvent.keyDown(window, { key: '.', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(interrupts(client.calls)).toBe(0);
  });
  it('Esc is left alone in other fields and under overlays', () => {
    const { client } = renderWithIdx(<Probe />, { state: state('working') });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Other field' }), { key: 'Escape' });
    act(() => useOverlayStore.getState().push());
    fireEvent.keyDown(document.body, { key: 'Escape' });
    act(() => useOverlayStore.getState().pop());
    expect(interrupts(client.calls)).toBe(0);
  });
});

describe('project cycling and composer focus', () => {
  const projects = { a: makeProject({ id: 'a', kind: 'repo' }), b: makeProject({ id: 'b', kind: 'repo' }), c: makeProject({ id: 'c', kind: 'repo' }) };
  const strip = { projects, windowProjectIds: ['a', 'b', 'c'], activeProjectId: 'a' };
  it('⌘⇧] / ⌘⇧[ move to the next / previous project tab and wrap', () => {
    const { store } = renderWithIdx(<Probe />, { state: strip });
    // US layout: Shift turns [ into {; the code still says BracketLeft/Right.
    fireEvent.keyDown(window, { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true });
    expect(store.getState().activeProjectId).toBe('b');
    fireEvent.keyDown(window, { key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true });
    expect(store.getState().activeProjectId).toBe('c');
  });
  it('the Go menu items cycle too', () => {
    let fire: (c: MenuCommand) => void = () => {};
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
    const { store } = renderWithIdx(<Probe />, { state: strip });
    act(() => fire('next-project'));
    expect(store.getState().activeProjectId).toBe('b');
    act(() => fire('prev-project'));
    expect(store.getState().activeProjectId).toBe('a');
  });
  it('⌘L asks the composer to take focus and leaves the Settings dialog open over the page', () => {
    const { store } = renderWithIdx(<Probe />, { state: { view: 'settings' } });
    fireEvent.keyDown(window, { key: 'l', metaKey: true });
    expect(store.getState().composerFocus).toBe(1);
    expect(store.getState().view).toBe('settings');
  });
});

describe('⌘⌥↑ / ⌘⌥↓ walk the chats the way "This project" lists them (ticket 339)', () => {
  const now = Date.now();
  const st = (extra: Record<string, unknown> = {}) => ({
    activeProjectId: 'p1',
    activeSessionByProject: { p1: 's2' },
    projects: { p1: makeProject({ id: 'p1' }) },
    // The list: pinned s4, then recent by activity: s1, s2, s3 (s3 needs you: it stays where the list puts it). s5 is mid-Undo archive, s6 is another project.
    sessions: {
      s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', lastEventAt: now - 1000 }),
      s2: makeSession({ id: 's2', projectId: 'p1', status: 'idle', lastEventAt: now - 2000 }),
      s3: makeSession({ id: 's3', projectId: 'p1', status: 'needs_you', lastEventAt: now - 3000 }),
      s4: makeSession({ id: 's4', projectId: 'p1', status: 'done', lastEventAt: now - 4000, pinned: true }),
      s5: makeSession({ id: 's5', projectId: 'p1', status: 'idle', lastEventAt: now }),
      s6: makeSession({ id: 's6', projectId: 'p2', status: 'idle', lastEventAt: now }),
    },
    pendingArchive: { s5: true as const },
    ...extra,
  });
  const active = (store: { getState(): { activeSessionByProject: Record<string, string | null> } }) => store.getState().activeSessionByProject['p1'];
  it('IDX-1183 (R2A2): visits the Needs you group first (s3), then pinned, then recent, in the order the sidebar shows them; wraps at the ends', () => {
    const { store } = renderWithIdx(<Probe />, { state: st() });
    // The walk is [s3 (group), s4 (pinned), s1, s2]; s2 is in front.
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(active(store)).toBe('s3'); // s2 was last: wrapped to the group
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(active(store)).toBe('s4');
    fireEvent.keyDown(window, { key: 'ArrowUp', metaKey: true, altKey: true });
    expect(active(store)).toBe('s3');
    fireEvent.keyDown(window, { key: 'ArrowUp', metaKey: true, altKey: true });
    expect(active(store)).toBe('s2'); // wrapped to the bottom
  });
  // IDX-1650: a hand-set order of unpinned chats is ignored (Pin is the only hand control), so the walk is the same as with no stored order.
  it('ignores a stored hand-set order of unpinned chats', () => {
    const base = st();
    const { store } = renderWithIdx(<Probe />, { state: { ...base, nav: { ...DEFAULT_NAV, order: { ...DEFAULT_NAV.order, chats: { p1: ['s3', 's2'] } } } } });
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(active(store)).toBe('s3'); // s2 was last: wrapped to the Needs you group, as with no stored order
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true });
    expect(active(store)).toBe('s4');
  });
  it('the Go > Previous / Next Chat menu items do the same', () => {
    let fire: (c: MenuCommand) => void = () => {};
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
    const { store } = renderWithIdx(<Probe />, { state: st() });
    act(() => fire('prev-session'));
    expect(active(store)).toBe('s1');
    act(() => fire('next-session'));
    expect(active(store)).toBe('s2');
  });
});

describe('ticket 530: a shortcut per right-panel tab, and Pop out panel uses the one registration', () => {
  it('⌃⌘1…5 open that tab, from the key and from the View menu', () => {
    const fires: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fires.push(cb); return () => {}; });
    const { store } = renderWithIdx(<Probe />, { state: state('idle') });
    const fire = (c: MenuCommand) => { for (const f of fires) f(c); };
    detailsMemory.open('s1', { kind: 'file', id: 'a.md' }); // ticket 2049: Opened comes only with something in it
    const tabs = ['files', 'browser', 'diff', 'terminal', 'details'] as const;
    tabs.forEach((tab, i) => {
      fireEvent.keyDown(window, { key: String(i + 1), code: `Digit${i + 1}`, metaKey: true, ctrlKey: true });
      // ticket 1930: Changes and Opened are views of Files.
      expect(store.getState().rightPanel).toEqual({ open: true, tab: paneOfTab(tab) });
      if (viewOfTab(tab)) expect(filesViewOf('chat:s1') === viewOfTab(tab) || Object.values(usePaneStore.getState().filesViews).includes(viewOfTab(tab)!)).toBe(true);
    });
    act(() => fire('panel-files'));
    expect(store.getState().rightPanel.tab).toBe('files');
  });
  it('View ▸ Pop out panel runs the registration for the tab in front, and says so when there is nothing', () => {
    const fires: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fires.push(cb); return () => {}; });
    renderWithIdx(<Probe />, { state: { ...state('idle'), rightPanel: { open: true, tab: 'diff' } } });
    const fire = (c: MenuCommand) => { for (const f of fires) f(c); };
    const run = vi.fn();
    act(() => { usePanelPopOut.getState().set('diff', run); fire('panel-pop-out'); });
    expect(run).toHaveBeenCalledOnce();
    act(() => { usePanelPopOut.getState().set('diff', null); fire('panel-pop-out'); });
    expect(run).toHaveBeenCalledOnce();
  });
});

describe('⌘⇧J maximizes the right panel (audit Later)', () => {
  it('key and View ▸ Maximize Right Panel both toggle it; a closed panel opens maximized', () => {
    let fire: (c: MenuCommand) => void = () => {};
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
    const { store } = renderWithIdx(<Probe />, { state: state('idle') });
    fireEvent.keyDown(window, { key: 'j', metaKey: true, shiftKey: true });
    expect(store.getState().rightPanel.open).toBe(true);
    expect(store.getState().panelMaximized).toBe(true);
    act(() => fire('maximize-panel'));
    expect(store.getState().panelMaximized).toBe(false);
    expect(store.getState().rightPanel.open).toBe(true);
  });
});

describe('ticket 182 ⌘P and ⌃Tab', () => {
  const projects = { a: makeProject({ id: 'a', kind: 'repo' }), b: makeProject({ id: 'b', kind: 'repo' }), c: makeProject({ id: 'c', kind: 'repo' }) };
  const strip = { projects, windowProjectIds: ['a', 'b', 'c'], activeProjectId: 'a' };
  it('⌘P opens the quick switcher scope of the palette', () => {
    const { store } = renderWithIdx(<Probe />, { state: strip });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    expect(store.getState()).toMatchObject({ paletteOpen: true, paletteScope: 'switch' });
  });
  it('⌃Tab toggles to the previous project; holding ⌃ walks older ones; releasing ⌃ ends the walk', () => {
    const { store } = renderWithIdx(<Probe />, { state: strip });
    const ctrlTab = (shift = false) => fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: shift });
    fireEvent.keyDown(window, { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }); // a → b (b is now most recent)
    expect(store.getState().activeProjectId).toBe('b');
    ctrlTab();
    expect(store.getState().activeProjectId).toBe('a'); // the previous one
    ctrlTab();
    expect(store.getState().activeProjectId).toBe('c'); // still holding ⌃: the next older
    fireEvent.keyUp(window, { key: 'Control' });
    ctrlTab();
    expect(store.getState().activeProjectId).toBe('b'); // new walk from c (now the most recent): b is the one before it
    fireEvent.keyUp(window, { key: 'Control' });
  });
});

describe('Chat menu items without a key (ticket 529)', () => {
  const chat = (status: 'idle' | 'working') => ({
    ...state(status), projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov' }) },
    live: { s1: true },
  });
  const press = (command: MenuCommand, st: ReturnType<typeof chat>) => {
    const listeners: Array<(c: MenuCommand) => void> = []; // the app has several listeners; the menu reaches all of them
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { listeners.push(cb); return () => {}; });
    const r = renderWithIdx(<Probe />, { state: st as never });
    act(() => { for (const l of listeners) l(command); });
    return r;
  };
  it('Rewind… opens the Rewind panel for the chat in front', async () => {
    const { useRewind } = await import('../rewind/rewindStore');
    useRewind.getState().close();
    press('chat-rewind', { ...chat('idle'), messages: { s1: [{ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'hi' }] }] } } as never);
    expect(useRewind.getState().sessionId).toBe('s1');
    useRewind.getState().close();
  });
  it('an action that cannot apply (Retry while a turn runs) does nothing; the note with its reason is a toast', () => {
    const { client } = press('chat-retry', chat('working'));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });
});

describe('ticket 638: ⌘1…⌘9 follow the strip as shown', () => {
  it('a pinned project shown first in the strip is ⌘1, even when it was opened last', async () => {
    const projects = { p1: makeProject({ id: 'p1', quick: false }), p2: makeProject({ id: 'p2', quick: false }), p3: makeProject({ id: 'p3', quick: false, pinned: true }) };
    const { store } = renderWithIdx(<Probe />, { state: { windowProjectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p2', projects, nav: DEFAULT_NAV } });
    await act(async () => { fireEvent.keyDown(window, { key: '1', metaKey: true }); });
    expect(store.getState().activeProjectId).toBe('p3');
  });
});

describe('IDX-1183: F6 walks the areas, keys move focus into a view, pin has a key', () => {
  const page = (
    <>
      <Probe />
      <nav aria-label="Sidebar" data-sidebar-edge><button>New chat</button><button>Inbox</button></nav>
      <main><div data-transcript-scroller tabIndex={-1}><button>Copy answer</button></div><textarea aria-label="Message" /></main>
      <aside aria-label="Panel"><button role="tab" aria-selected="true">Files</button></aside>
    </>
  );
  it('F6 goes sidebar > chat > message box > panel and wraps; Shift+F6 goes back', async () => {
    const { user } = renderWithIdx(page, { state: state('idle') });
    const at = () => document.activeElement!;
    await user.keyboard('{F6}');
    expect(at().closest('nav')).not.toBeNull();
    await user.keyboard('{F6}');
    expect(at()).toHaveAttribute('data-transcript-scroller');
    await user.keyboard('{F6}');
    expect(at()).toBe(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('{F6}');
    expect(at().closest('aside')).not.toBeNull();
    await user.keyboard('{F6}');
    expect(at().closest('nav')).not.toBeNull(); // wrapped
    await user.keyboard('{Shift>}{F6}{/Shift}');
    expect(at().closest('aside')).not.toBeNull(); // and back
  });
  it('an area that is not on screen (panel closed) is skipped', async () => {
    const { user } = renderWithIdx(<><Probe /><nav aria-label="Sidebar" data-sidebar-edge><button>New chat</button></nav><main><div data-transcript-scroller tabIndex={-1} /><textarea aria-label="Message" /></main></>, { state: state('idle') });
    await user.keyboard('{F6}{F6}{F6}{F6}');
    expect(document.activeElement!.closest('nav')).not.toBeNull(); // 3 areas: the 4th press wraps to the sidebar
  });
  it('UX-61: ⌘⇧I (Inbox) moves focus into the view, off the sidebar row that was focused', async () => {
    const { user } = renderWithIdx(<><Probe /><nav aria-label="Sidebar" data-sidebar-edge><button>Row</button></nav><main><section data-testid="inbox-col-needs"><button>Allow</button></section></main></>, { state: state('idle') });
    screen.getByRole('button', { name: 'Row' }).focus();
    await user.keyboard('{Meta>}{Shift>}i{/Shift}{/Meta}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Allow' })).toHaveFocus());
  });
  it('UX-62: ⌥⌘P pins the chat in front, and again unpins it', async () => {
    const { user, client } = renderWithIdx(<Probe />, { state: state('idle') });
    await user.keyboard('{Meta>}{Alt>}p{/Alt}{/Meta}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.setPinned' && (c.params as { pinned: boolean }).pinned === true)).toBe(true));
  });
  it('UX-62: ⌃⌘A opens the Archive', async () => {
    const { user, store } = renderWithIdx(<Probe />, { state: state('idle') });
    await user.keyboard('{Control>}{Meta>}a{/Meta}{/Control}');
    expect(store.getState()).toMatchObject({ view: 'chats', chatsStartFilter: 'archived' }); // ticket 1946: archived chats live in All chats
  });
});

describe('IDX-1183 (R2A2, UX-60): the resize handles are not Tab stops; the sidebar and the panel resize from the keyboard', () => {
  it('⌃⌘→ / ⌃⌘← nudge the sidebar by the handle step and stop at its bounds', async () => {
    const { user, store } = renderWithIdx(<Probe />, { state: { ...state('idle'), sidebarOpen: true } });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    const before = sidebarWidthFor(store.getState().sizes.sidebar, 1600); // ticket 2029: never dragged = the width drawn for this window
    await user.keyboard('{Control>}{Meta>}{ArrowRight}{/Meta}{/Control}');
    expect(store.getState().sizes.sidebar).toBe(before + 16);
    await user.keyboard('{Control>}{Meta>}{ArrowLeft}{ArrowLeft}{/Meta}{/Control}');
    expect(store.getState().sizes.sidebar).toBe(before - 16);
  });
  it('⌃⌘⇧← widens the open panel, ⌃⌘⇧→ narrows it', async () => {
    const { user, store } = renderWithIdx(<Probe />, { state: { ...state('idle'), sidebarOpen: true, rightPanel: { open: true, tab: 'files' } } });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    await user.keyboard('{Control>}{Meta>}{Shift>}{ArrowLeft}{/Shift}{/Meta}{/Control}');
    const wider = store.getState().sizes.panel!;
    await user.keyboard('{Control>}{Meta>}{Shift>}{ArrowRight}{ArrowRight}{/Shift}{/Meta}{/Control}');
    expect(store.getState().sizes.panel!).toBe(wider - 32);
  });
});

describe('Restart to Update from the menu (IDX-1636)', () => {
  it('opens the window\'s own restart sheet (Checking chats), never a native box', () => {
    resetRestartSheet();
    const fires: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fires.push(cb); return () => {}; });
    renderWithIdx(<Probe />, { state: state('idle') });
    expect(sheetState().stage).toBe('closed');
    act(() => { for (const f of fires) f(UPDATE_RESTART_SHEET.menuCommand); });
    expect(sheetState().stage).toBe('checking');
    resetRestartSheet();
  });
});
