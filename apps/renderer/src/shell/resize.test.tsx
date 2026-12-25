import { LAYOUT, PANES } from '#config';
import { usePaneStore } from '../panes/paneStore';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../composer/Composer';
import { IdxProvider } from '../store/context';
import { createIdxStore } from '../store/store';
import { TerminalRegistryProvider } from '../terminal';
import { TerminalView } from '../terminal/TerminalView';
import { TerminalRegistry, type FitLike, type XtermLike } from '../terminal/terminal-registry';
import type { TerminalTransport } from '../terminal/transport';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { AppShell } from './AppShell';
import { clamp, DEFAULT_SIZES, paneAreaBounds, sidebarWidthFor } from './layout';

beforeEach(() => { usePaneStore.setState({ sizes: {}, byChat: {} }); });

const ready = { boot: { status: 'ready' as const, error: null }, windowProjectIds: ['p1'], activeProjectId: 'p1' };
const shell = (panel = <div>panel</div>) => <AppShell topBar={<div>top</div>} sidebar={<nav aria-label="Sessions">side</nav>} main={<div>chat</div>} panel={panel} />;
const setWindow = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
};
const drag = (el: HTMLElement, axis: 'x' | 'y', from: number, to: number) => {
  const k = axis === 'x' ? 'clientX' : 'clientY';
  fireEvent.pointerDown(el, { [k]: from, pointerId: 1, button: 0 });
  fireEvent.pointerMove(el, { [k]: (from + to) / 2, pointerId: 1 });
  fireEvent.pointerMove(el, { [k]: to, pointerId: 1 });
  fireEvent.pointerUp(el, { pointerId: 1 });
};

beforeEach(() => setWindow(1600, 1000));

describe('resizable shell', () => {
  it('drag the sidebar edge → store → one bridge write with the new width on release', () => {
    mockMatchMedia(() => true);
    const { store } = renderWithIdx(shell(), { state: ready });
    const h = screen.getByRole('separator', { name: 'Resize sidebar' });
    const shown = sidebarWidthFor(DEFAULT_SIZES.sidebar, 1600);
    expect(screen.getByTestId('sidebar-column')).toHaveStyle({ width: `${shown}px` });
    const before = vi.mocked(pm().persistWindow).mock.calls.length;
    fireEvent.pointerDown(h, { clientX: shown, pointerId: 1, button: 0 });
    fireEvent.pointerMove(h, { clientX: 230, pointerId: 1 });
    fireEvent.pointerMove(h, { clientX: 216, pointerId: 1 });
    expect(store.getState().sizes.sidebar).toBe(216);
    expect(pm().persistWindow).toHaveBeenCalledTimes(before); // nothing written mid-drag
    fireEvent.pointerUp(h, { pointerId: 1 });
    expect(pm().persistWindow).toHaveBeenCalledTimes(before + 1);
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({
      layout: expect.objectContaining({ sizes: { ...DEFAULT_SIZES, sidebar: 216 } }),
    }));
    expect(screen.getByTestId('sidebar-column')).toHaveStyle({ width: '216px' });
    drag(h, 'x', 216, 0);
    expect(store.getState().sizes.sidebar).toBe(LAYOUT.sidebar.min);
  });

  it('the right panel widens when dragged left, capped at 60% of the window and by the chat minimum; double-click resets', () => {
    mockMatchMedia(() => true);
    const { store } = renderWithIdx(shell(), { state: { ...ready, rightPanel: { open: true, tab: 'files' } } });
    const h = screen.getByRole('separator', { name: 'Resize panel' });
    drag(h, 'x', 1000, 900);
    const side = sidebarWidthFor(DEFAULT_SIZES.sidebar, 1600);
    const bounds = paneAreaBounds(1600, side);
    // undragged: a share of the room beside the sidebar, never so wide the chat's text column drops under its width
    const start = clamp(Math.min((1600 - side) * PANES.areaShare, 1600 - side - LAYOUT.rightPanel.chatText - LAYOUT.rightPanel.chatTextInset), bounds);
    expect(store.getState().sizes.panel).toBe(start + 100);
    // Remembered for this chat too (its draft key here), so another chat keeps its own width.
    expect(usePaneStore.getState().sizes['project:p1']?.panel).toBe(start + 100);
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: `${start + 100}px` });
    drag(h, 'x', 800, 0);
    // 60% of the window, or less when the chat would drop under its minimum width (PANES.chatMin).
    const cap = Math.min(1600 * LAYOUT.rightPanel.maxFraction, 1600 - side - PANES.chatMin);
    expect(store.getState().sizes.panel).toBe(cap);
    expect(h).toHaveAttribute('aria-valuemax', String(cap));
    fireEvent.doubleClick(h);
    expect(store.getState().sizes.panel).toBe(start);
  });

  it('collapse rule: under the wide breakpoint (or sidebar closed) the sidebar handle is gone', () => {
    const media = mockMatchMedia(() => false);
    const { store } = renderWithIdx(shell(), { state: ready });
    expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).toBeNull();
    act(() => media.set(() => true));
    expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toBeInTheDocument();
    act(() => store.setState({ sidebarOpen: false }));
    expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).toBeNull();
  });

  it('owner issue 13: on a small window a sidebar drag passes through 280 without snapping back to the small default, and double-click goes back to it', () => {
    mockMatchMedia(() => true);
    setWindow(1050, 800);
    const { store } = renderWithIdx(shell(), { state: ready });
    const col = () => Number.parseFloat(screen.getByTestId('sidebar-column').style.width);
    const h = screen.getByRole('separator', { name: 'Resize sidebar' });
    const start = col();
    expect(start).toBe(256);
    fireEvent.pointerDown(h, { clientX: start, pointerId: 1, button: 0 });
    expect(h).toHaveAttribute('data-dragging');
    const seen: number[] = [];
    for (let x = start; x <= 320; x += 4) {
      fireEvent.pointerMove(h, { clientX: x, pointerId: 1 });
      seen.push(col());
    }
    fireEvent.pointerUp(h, { pointerId: 1 });
    expect(h).not.toHaveAttribute('data-dragging');
    // No jump: every step is at least the one before, and 268 is never redrawn as the window's width.
    for (let i = 1; i < seen.length; i++) expect(seen[i]!, `step ${i}`).toBeGreaterThanOrEqual(seen[i - 1]!);
    expect(col()).toBe(320);
    fireEvent.doubleClick(h);
    expect(store.getState().sizes.sidebar).toBe(DEFAULT_SIZES.sidebar);
    expect(col()).toBe(256);
  });

  it('owner issue 13: arrow keys on the focused sidebar edge nudge it, within the size-token bounds', () => {
    mockMatchMedia(() => true);
    const { store } = renderWithIdx(shell(), { state: ready });
    const h = screen.getByRole('separator', { name: 'Resize sidebar' });
    expect(h).toHaveAttribute('aria-valuemin', String(LAYOUT.sidebar.min));
    act(() => h.focus());
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    expect(store.getState().sizes.sidebar).toBe(sidebarWidthFor(DEFAULT_SIZES.sidebar, 1600) + LAYOUT.handleNudge);
    fireEvent.keyDown(h, { key: 'Home' });
    expect(store.getState().sizes.sidebar).toBe(LAYOUT.sidebar.min);
  });

  it('restored sizes apply, and a window too small for the stored panel width clamps it at render only', () => {
    mockMatchMedia(() => true);
    setWindow(1700, 800);
    const { store } = renderWithIdx(shell(), { state: { ...ready, rightPanel: { open: true, tab: 'files' }, sizes: { sidebar: 300, panel: 1200, composer: 200 } } });
    expect(screen.getByTestId('sidebar-column')).toHaveStyle({ width: '300px' });
    expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveStyle({ width: `${Math.min(Math.floor(1700 * LAYOUT.rightPanel.maxFraction), 1700 - 300 - PANES.chatMin)}px` });
    expect(store.getState().sizes.panel).toBe(1200);
  });

  it('composer: dragging the top edge up raises the max height (≤ half the viewport) and persists it', () => {
    setWindow(1600, 800);
    const { store } = renderWithIdx(<Composer />, { state: { ...ready, projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: null } } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toHaveStyle({ maxHeight: `${DEFAULT_SIZES.composer}px` });
    const edge = screen.getByRole('separator', { name: 'Resize message box' });
    expect(edge).toHaveAttribute('aria-valuemax', '400');
    fireEvent.pointerDown(edge, { clientY: 600, pointerId: 1, button: 0 });
    fireEvent.pointerMove(edge, { clientY: 550, pointerId: 1 });
    expect(box).toHaveStyle({ maxHeight: '370px', minHeight: '370px' }); // previews while dragging
    fireEvent.pointerUp(edge, { pointerId: 1 });
    expect(box).toHaveStyle({ maxHeight: '370px' });
    expect(box.style.minHeight).toBe(''); // then auto-grows with content up to the max
    expect(pm().persistWindow).toHaveBeenLastCalledWith(expect.objectContaining({ layout: expect.objectContaining({ sizes: { ...DEFAULT_SIZES, composer: 370 } }) }));
    drag(edge, 'y', 600, 0);
    expect(store.getState().sizes.composer).toBe(400);
  });
});

// --- Terminal boundary: a panel resize must end with terminal.resize through E's registry (never a direct fit). ---
class Term implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; options = {};
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el; }
  write(): void {}
  onData() { return { dispose: () => {} }; }
  refresh(): void {}
  clearTextureAtlas(): void {}
  dispose(): void {}
  loadAddon(): void {}
}
const observers: Array<() => void> = [];
const realRO = globalThis.ResizeObserver;
const realRaf = globalThis.requestAnimationFrame;

describe('panel resize → terminal', () => {
  beforeEach(() => {
    observers.length = 0;
    globalThis.ResizeObserver = class { constructor(cb: () => void) { observers.push(cb); } observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof requestAnimationFrame;
  });
  afterEach(() => { globalThis.ResizeObserver = realRO; globalThis.requestAnimationFrame = realRaf; });

  it('dragging the panel wider ends with transport.resize for the terminal (via registry.fitAndSync)', async () => {
    mockMatchMedia(() => true);
    const term = new Term();
    // The proposed grid follows the panel width the shell renders (stands in for xterm's fit addon measuring it).
    const aside = () => screen.getByRole('complementary', { name: 'Panel' });
    const cols = () => Math.floor(Number.parseFloat(aside().style.width) / 9);
    const fit: FitLike = { proposeDimensions: () => ({ cols: cols(), rows: 40 }), fit: () => { term.cols = cols(); term.rows = 40; } };
    const resizes: Array<[string, number, number]> = [];
    const transport: TerminalTransport = {
      open: async (p) => ({ terminalId: p.terminalId ?? 't1', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false }),
      write: () => {}, resize: (id, c, r) => { resizes.push([id, c, r]); }, close: () => {}, rerun: async () => {},
      onEvent: () => () => {},
    };
    const registry = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {} });
    // A stored (dragged) 540px panel: the 9px-per-column stand-in then opens at exactly 80 columns.
    const store = createIdxStore('w1', { ...ready, rightPanel: { open: true, tab: 'terminal' }, sizes: { ...DEFAULT_SIZES, panel: 540 } });
    render(
      <IdxProvider store={store} client={createFakeHost()}>
        <TerminalRegistryProvider registry={registry}>
          {shell(<TerminalView terminalId="t1" open={{ projectId: 'p1', cwd: '/proj', cols: 80, rows: 24 }} visible />)}
        </TerminalRegistryProvider>
      </IdxProvider>,
    );
    await act(async () => {});
    expect(resizes).toEqual([]); // opened at the fitted size
    drag(screen.getByRole('separator', { name: 'Resize panel' }), 'x', 1000, 820);
    expect(aside()).toHaveStyle({ width: '720px' });
    act(() => observers.forEach((cb) => cb())); // the browser reports the terminal box's new size
    expect(resizes).toEqual([['t1', 80, 40]]);
  });
});
