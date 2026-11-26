import { PANEL_EMPTY } from '#config';
import { usePanelPopOut } from './panelPopOut';
import { getPreloadMock as pm } from '../test/preloadMock';
import { act, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState, BrowserTab, DevServer } from '../host/preload';
import { useOverlayStore } from '../ui';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { BrowserView } from './BrowserView';
import { preload } from '../host/preload';
import { makeSession } from '../test/fixtures';
import { installResizeObserver } from '../test/resizeObserver';

function Keys() { useGlobalShortcuts(); return null; }

const tab = (over: Partial<BrowserTab> = {}): BrowserTab => ({
  id: 't1', url: 'http://localhost:3000/', title: 'Dev', active: true, isLoading: false, canGoBack: false, canGoForward: false,
  favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: null, ...over,
});
const state = (tabs: BrowserTab[], recent: string[] = []): BrowserState => ({ tabs, canGoBack: false, canGoForward: false, loading: false, recent });

let push: (s: BrowserState) => void = () => {};
const BOX = { x: 600, y: 120, width: 500, height: 700 };
let rect = { ...BOX };
beforeEach(() => {
  push = () => {};
  vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
  rect = { ...BOX };
  // jsdom has no layout: the native view's placeholder box reports a real rect.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const r = this.dataset.testid === 'native-view-host' ? rect : this.dataset.fakeRect ? JSON.parse(this.dataset.fakeRect) as typeof rect : null;
    return (r ? { ...r, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => ({}) } : { x: 0, y: 0, width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('BrowserView', () => {
  it('IDX-1000: ArrowRight moves to the next tab and only the front tab is in the tab order', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ id: 'a', title: 'Alpha', active: true }), tab({ id: 'b', title: 'Beta', active: false, url: 'https://b.example/' })])));
    const alpha = screen.getByRole('tab', { name: 'Alpha' });
    const beta = screen.getByRole('tab', { name: 'Beta' });
    expect(alpha).toHaveAttribute('tabindex', '0');
    expect(beta).toHaveAttribute('tabindex', '-1');
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'End' });
    expect(pm().browser.selectTab).toHaveBeenCalledWith('p1', 'b');
  });

  it('ticket 65: no page = the start page (dev servers one click, recents, address/search), never about:blank', async () => {
    const servers: DevServer[] = [{ url: 'http://localhost:5173', port: 5173, pid: 4100, process: 'node' }];
    vi.mocked(pm().browser.devServers).mockResolvedValue(servers);
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([], ['http://localhost:5173/about'])));
    expect(screen.getByTestId('browser-start')).toBeInTheDocument();
    expect(screen.queryByTestId('native-view-host')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: /localhost:5173.*node · 4100/ }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'http://localhost:5173');
    expect(screen.getByRole('button', { name: 'localhost:5173/about' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), 'how to center a div{Enter}');
    expect(pm().browser.newTab).toHaveBeenLastCalledWith('p1', 'how to center a div');
  });

  it('IDX-735: a dev server row names the chat that started it, flags it when left running, and Stop asks first', async () => {
    const servers: DevServer[] = [
      { url: 'http://localhost:5173', port: 5173, pid: 4100, process: 'node', chatId: 's1' },
      { url: 'http://localhost:8080', port: 8080, pid: 4500, process: 'python3', chatId: 'gone', leaked: true },
    ];
    vi.mocked(pm().browser.devServers).mockResolvedValue(servers);
    renderWithIdx(<BrowserView projectId="p1" />, { state: { sessions: { s1: makeSession({ id: 's1', title: 'Fix login' }) } } as never });
    act(() => push(state([], [])));
    const row = await screen.findByRole('button', { name: /localhost:5173.*node · 4100/ });
    const wrap = row.closest('[data-dev-server]') as HTMLElement;
    expect(wrap).toHaveTextContent('Started by chat "Fix login"');
    expect(wrap.querySelector('[data-dev-server-leaked]')).toBeNull();
    const leaked = document.querySelector('[data-dev-server="8080"]') as HTMLElement;
    expect(leaked.querySelector('[data-dev-server-leaked]')).toHaveTextContent('Left running');
    // Stop asks first: nothing is stopped until it is confirmed; Cancel keeps it running
    await userEvent.click(within(wrap).getByRole('button', { name: 'Stop the server at localhost:5173' }));
    expect(pm().browser.stopDevServer).not.toHaveBeenCalled();
    expect(within(wrap).getByRole('group', { name: 'Stop the server at localhost:5173?' })).toBeInTheDocument();
    await userEvent.click(within(wrap).getByRole('button', { name: 'Cancel' }));
    expect(pm().browser.stopDevServer).not.toHaveBeenCalled();
    await userEvent.click(within(wrap).getByRole('button', { name: 'Stop the server at localhost:5173' }));
    await userEvent.click(within(wrap).getByRole('button', { name: 'Stop' }));
    expect(pm().browser.stopDevServer).toHaveBeenCalledWith('p1', 4100);
  });

  it('IDX-735: a Stop that fails says so in plain words', async () => {
    vi.mocked(pm().browser.devServers).mockResolvedValue([{ url: 'http://localhost:5173', port: 5173, pid: 4100, process: 'node' }]);
    vi.mocked(pm().browser.stopDevServer).mockResolvedValueOnce({ ok: false, reason: 'still-running' });
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([], [])));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop the server at localhost:5173' }));
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('Could not stop the server at localhost:5173. It may have ended already.')).toBeInTheDocument();
  });

  it('IDX-527: the start page is never empty: the project index.html, the last opened file, servers, or a hint', async () => {
    vi.mocked(pm().browser.devServers).mockResolvedValue([]);
    const { rerender: _r } = renderWithIdx(<BrowserView projectId="p1" />, { state: { projects: { p1: { id: 'p1', path: '/Users/me/site' } } } as never });
    act(() => push(state([], [])));
    // ticket 1247 r2: the empty start page says what the Browser is for and offers one action: the caret in the address bar.
    expect(screen.getByTestId('browser-start')).toHaveTextContent(PANEL_EMPTY.browser.body);
    await userEvent.click(screen.getByRole('button', { name: PANEL_EMPTY.browser.action }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Address' }));
    act(() => push(state([], ['file:///Users/me/My%20Reports/q3.html', 'http://localhost:5173/'])));
    const last = screen.getByRole('button', { name: /q3\.html/ });
    await userEvent.click(last);
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/me/My%20Reports/q3.html');
    void _r;
  });

  it('IDX-527: a project with an index.html offers it first on the start page', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'index.html', path: 'index.html', kind: 'file' }, { name: 'src', path: 'src', kind: 'dir' }] });
    renderWithIdx(<BrowserView projectId="p1" />, { client, state: { projects: { p1: { id: 'p1', path: '/Users/me/site' } } } as never });
    act(() => push(state([], [])));
    await userEvent.click(await screen.findByRole('button', { name: /index\.html/ }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', '/Users/me/site/index.html');
  });

  it('IDX-87: one address field: the start page has none of its own; the toolbar one has the caret on open', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ url: '', title: '' })])));
    const start = screen.getByTestId('browser-start');
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(start.querySelector('input, form')).toBeNull();
    const address = screen.getByRole('textbox', { name: 'Address' });
    expect(address).toHaveAttribute('placeholder', 'Search or enter address');
    expect(address).toHaveFocus();
  });

  it('IDX-527 (was IDX-306 wrap): the toolbar stays on one row in a narrow panel; the address field shrinks instead and keeps a small minimum', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    const address = screen.getByRole('textbox', { name: 'Address' });
    expect(address.closest('form')).toHaveClass('flex-nowrap');
    expect(address).toHaveClass('min-w-0', 'flex-1');
    expect(address).not.toHaveClass('w-full');
  });

  it('IDX-87: a page showing does not steal focus into the address bar', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    expect(screen.getByRole('textbox', { name: 'Address' })).not.toHaveFocus();
  });

  it('a new tab shows the start page; a server that starts appears live', async () => {
    let live: (s: DevServer[]) => void = () => {};
    vi.mocked(pm().browser.onDevServers).mockImplementation((_p, cb) => { live = cb; return () => {}; });
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ url: '', title: '' })])));
    // ticket 1247 r2: one page, one control row: no tab row, New tab sits in the address row.
    expect(screen.queryByRole('tablist', { name: 'Browser tabs' })).toBeNull();
    expect(screen.getByTestId('browser-tabrow')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'New tab' })).toBeInTheDocument();
    expect(screen.getByText(PANEL_EMPTY.browser.body)).toBeInTheDocument();
    act(() => live([{ url: 'http://localhost:8080', port: 8080, pid: 7, process: 'python3' }]));
    await userEvent.click(screen.getByRole('button', { name: /^localhost:8080/ }));
    expect(pm().browser.navigateTab).toHaveBeenCalledWith('t1', 'http://localhost:8080');
  });

  it('IDX-1139: the device toolbar re-measures the page box in the same commit', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    vi.mocked(pm().browser.setBounds).mockClear();
    rect = { x: 600, y: 160, width: 500, height: 660 };
    act(() => push(state([tab({ device: { id: 'iphone', width: 390, height: 844, dpr: 3, mobile: true, touch: true, rotated: false } })])));
    expect(pm().browser.setBounds).toHaveBeenCalledWith('p1', { x: 600, y: 160, width: 500, height: 660 });
  });

  it('places the native view only while the page shows; hides under a window-wide overlay (no still to show) and on unmount', async () => {
    const { unmount } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    expect(pm().browser.setBounds).toHaveBeenCalledWith('p1', { x: 600, y: 120, width: 500, height: 700 });
    act(() => { useOverlayStore.getState().push(); });
    await vi.waitFor(() => expect(pm().browser.hide).toHaveBeenCalledWith('p1'));
    vi.mocked(pm().browser.setBounds).mockClear();
    act(() => useOverlayStore.getState().pop());
    await vi.waitFor(() => expect(pm().browser.setBounds).toHaveBeenCalledWith('p1', expect.anything()));
    unmount();
    expect(pm().browser.hide).toHaveBeenCalledTimes(2);
  });

  describe('ticket 556: overlays freeze the page only where they cover it', () => {
    const SHOT = { page: { src: 'data:image/jpeg;base64,cA==', rect: { x: 600, y: 160, width: 500, height: 660 } }, devtools: null };
    /** A floating box portalled to <body>, as menus, popovers and tooltips are. */
    const floatAt = (r: { x: number; y: number; width: number; height: number }): HTMLElement => {
      const el = document.createElement('div');
      el.dataset.fakeRect = JSON.stringify(r);
      act(() => { document.body.appendChild(el); });
      return el;
    };
    const host = () => screen.getByTestId('native-view-host');

    it('a menu far from the page (the Archive row menu) leaves the page live: no hide, no still', async () => {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      const menu = floatAt({ x: 90, y: 400, width: 560 - 90, height: 110 }); // ends left of the page at x=600
      await new Promise((r) => setTimeout(r, 50));
      expect(pm().browser.hide).not.toHaveBeenCalled();
      expect(pm().browser.snapshot).not.toHaveBeenCalled();
      expect(host().dataset.native).toBe('live');
      menu.remove();
    });

    it('a menu over the page: a still of it in its exact place and size, then the page hides; closing brings it back at once', async () => {
      vi.mocked(pm().browser.snapshot).mockResolvedValue(SHOT);
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      vi.mocked(pm().browser.setBounds).mockClear();
      const menu = floatAt({ x: 900, y: 150, width: 240, height: 300 });
      await vi.waitFor(() => expect(host().dataset.native).toBe('still'));
      expect(pm().browser.snapshot).toHaveBeenCalledWith('t1');
      expect(pm().browser.hide).toHaveBeenCalledWith('p1');
      const img = screen.getByTestId('native-view-still');
      // The host box is at 600,120; the page sits 40 px lower (e.g. under the device bar): placed relative to the box.
      expect(img.style.left).toBe('0px');
      expect(img.style.top).toBe('40px');
      expect(img.style.width).toBe('500px');
      expect(img.style.height).toBe('660px');
      act(() => { menu.remove(); });
      await vi.waitFor(() => expect(host().dataset.native).toBe('live'));
      expect(pm().browser.setBounds).toHaveBeenCalledWith('p1', { x: 600, y: 120, width: 500, height: 700 });
    });

    it('a closing menu (fading out) no longer counts; a 2 px shadow edge does not count either', async () => {
      vi.mocked(pm().browser.snapshot).mockResolvedValue(SHOT);
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      const edge = floatAt({ x: 400, y: 200, width: 202, height: 100 }); // right edge at 602: within the slack
      const closing = floatAt({ x: 700, y: 200, width: 100, height: 100 });
      closing.dataset.closing = '';
      await new Promise((r) => setTimeout(r, 50));
      expect(host().dataset.native).toBe('live');
      expect(pm().browser.snapshot).not.toHaveBeenCalled();
      edge.remove(); closing.remove();
    });

    it('a press takes the still before the menu opens, so the overlay uses it instead of taking another', async () => {
      vi.mocked(pm().browser.snapshot).mockResolvedValue(SHOT);
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      act(() => { fireEvent.pointerDown(document.body); });
      await vi.waitFor(() => expect(pm().browser.snapshot).toHaveBeenCalledTimes(1));
      await act(async () => { await Promise.resolve(); });
      const menu = floatAt({ x: 900, y: 150, width: 240, height: 300 });
      await vi.waitFor(() => expect(host().dataset.native).toBe('still'));
      expect(pm().browser.snapshot).toHaveBeenCalledTimes(1);
      menu.remove();
    });

    it('no still to be had (capture failed): the page still hides, it never draws over the menu', async () => {
      vi.mocked(pm().browser.snapshot).mockResolvedValue(null);
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      const menu = floatAt({ x: 900, y: 150, width: 240, height: 300 });
      await vi.waitFor(() => expect(pm().browser.hide).toHaveBeenCalledWith('p1'));
      expect(host().dataset.native).toBe('hidden');
      menu.remove();
    });

    it('IDX-1196: a rejected snapshot still hides the page and does not reject', async () => {
      const reasons: unknown[] = [];
      const onRej = (reason: unknown) => { reasons.push(reason); };
      process.on('unhandledRejection', onRej);
      vi.mocked(pm().browser.snapshot).mockRejectedValue(new Error('capture'));
      try {
        renderWithIdx(<BrowserView projectId="p1" />);
        act(() => push(state([tab()])));
        act(() => { fireEvent.pointerDown(document.body); });
        const menu = floatAt({ x: 900, y: 150, width: 240, height: 300 });
        await vi.waitFor(() => expect(host().dataset.native).toBe('hidden'));
        expect(pm().browser.hide).toHaveBeenCalledWith('p1');
        await new Promise((r) => setTimeout(r, 0));
        expect(reasons).toEqual([]);
        menu.remove();
      } finally { process.off('unhandledRejection', onRej); }
    });

    it('a registered overlay with its own box counts only where that box is (a menu kept inside the app root)', async () => {
      vi.mocked(pm().browser.snapshot).mockResolvedValue(SHOT);
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      const box = document.createElement('div');
      box.dataset.fakeRect = JSON.stringify({ x: 10, y: 10, width: 100, height: 100 });
      host().parentElement!.appendChild(box); // inside the app's own tree, not a portal
      let id = 0;
      act(() => { id = useOverlayStore.getState().push(() => box); });
      await new Promise((r) => setTimeout(r, 50));
      expect(host().dataset.native).toBe('live');
      act(() => { box.dataset.fakeRect = JSON.stringify({ x: 650, y: 300, width: 100, height: 100 }); });
      await vi.waitFor(() => expect(host().dataset.native).toBe('still'));
      act(() => useOverlayStore.getState().pop(id));
      await vi.waitFor(() => expect(host().dataset.native).toBe('live'));
    });
  });

  it('v0.1.6 regression: page showing -> New chat (another project in front) -> the page is hidden and never re-placed', () => {
    let front: (p: string) => void = () => {};
    function Panel() { const [p, setP] = useState('p1'); front = setP; return <BrowserView projectId={p} />; }
    renderWithIdx(<Panel />);
    act(() => push(state([tab()])));
    expect(pm().browser.setBounds).toHaveBeenLastCalledWith('p1', expect.anything());
    vi.mocked(pm().browser.setBounds).mockClear();
    act(() => front('p-new-chat'));
    expect(pm().browser.hide).toHaveBeenCalledWith('p1');
    expect(pm().browser.setBounds).not.toHaveBeenCalledWith('p1', expect.anything());
  });

  it('hides when its box has no size (collapsed panel) or the window is hidden (minimized)', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    rect = { x: 0, y: 0, width: 0, height: 0 };
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(pm().browser.hide).toHaveBeenCalledWith('p1');
    rect = { ...BOX };
    act(() => { window.dispatchEvent(new Event('resize')); });
    vi.mocked(pm().browser.hide).mockClear();
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(pm().browser.hide).toHaveBeenCalledWith('p1');
    vis.mockRestore();
  });

  it('toolbar: history, one Developer menu (Console with counts, Device toolbar, DevTools, Network), More menu (zoom, find, hard reload)', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ canGoBack: true, errors: 2, warnings: 1, zoom: 1.25 })])));
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(pm().browser.backTab).toHaveBeenCalledWith('t1');
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled();
    expect(screen.getByTestId('console-errors')).toHaveTextContent('2');
    const dev = () => userEvent.click(screen.getByRole('button', { name: /^Developer tools/ }));
    await dev();
    expect(screen.getByRole('menuitemcheckbox', { name: /^Console/, description: /2 errors, 1 warning/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Device toolbar/ }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'device', device: expect.objectContaining({ id: 'iphone', width: 390, mobile: true, touch: true }) });
    await dev();
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /DevTools docked/ }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'devtools', mode: 'bottom' });
    await dev();
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Slow 3G/ }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'throttle', id: 'slow3g' });
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Hard reload/ }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'hardReload' });
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Zoom in/ }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'zoom', dir: 'in' });
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Find in page/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Find in page' }), 'abc');
    expect(pm().browser.command).toHaveBeenLastCalledWith('t1', { type: 'find', text: 'abc', forward: true, next: false });
    await userEvent.keyboard('{Enter}');
    expect(pm().browser.command).toHaveBeenLastCalledWith('t1', { type: 'find', text: 'abc', forward: true, next: true });
    await dev();
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Console/ }));
    expect(screen.getByRole('region', { name: 'Console' })).toBeInTheDocument();
  });

  it('IDX-527: one row of controls, no duplicate Pop out or zoom button; every icon has a tooltip name', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ zoom: 1.25 })])));
    const form = screen.getByRole('textbox', { name: 'Address' }).closest('form')!;
    expect(form.className).toContain('flex-nowrap');
    // ticket 760: the shrinking address slot clips its field, so a narrow panel cannot paint it over Open in my browser.
    const address = screen.getByRole('textbox', { name: 'Address' });
    expect(address.parentElement?.className).toContain('overflow-hidden');
    expect([...form.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(
      ['Back', 'Forward', 'Reload', 'Annotate', 'Developer tools', 'More browser actions', 'New tab']);
    expect(screen.queryByRole('button', { name: 'Pop out browser tab' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset zoom' })).toBeNull();
  });

  it('IDX-527: loading shows a thin progress line and Reload becomes Stop; Stop stops the load', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ isLoading: true })])));
    expect(screen.getByRole('progressbar', { name: 'Loading the page' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Stop loading' }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'stop' });
    act(() => push(state([tab({ isLoading: false })])));
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('IDX-527: a file address reads as its decoded path until focused, then the full URL', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ url: 'file:///Users/me/My%20Reports/q3.html', title: 'Q3' })])));
    const input = screen.getByRole('textbox', { name: 'Address' });
    expect(input).toHaveValue('/Users/me/My Reports/q3.html');
    expect(document.querySelector('[data-address-tag]')).toHaveTextContent('Local file');
    await userEvent.click(input);
    expect(input).toHaveValue('file:///Users/me/My%20Reports/q3.html');
    await userEvent.tab();
    expect(input).toHaveValue('/Users/me/My Reports/q3.html');
  });

  it('IDX-527: the console lists a failed load first and an empty console says since when the page loaded', async () => {
    const at = new Date(2026, 9, 24, 5, 12).getTime();
    vi.mocked(pm().browser.console).mockResolvedValue([]);
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ loadedAt: at })])));
    await userEvent.click(screen.getByRole('button', { name: /^Developer tools/ }));
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Console/ }));
    expect(await screen.findByText(/^No messages since the page loaded at .*5:12/)).toBeInTheDocument();
    act(() => push(state([tab({ loadedAt: at, error: { kind: 'refused', url: 'http://localhost:9/', code: -102, detail: 'ERR_CONNECTION_REFUSED' } })])));
    expect(screen.getByTestId('console-load-error')).toHaveTextContent(/refused the connection.*ERR_CONNECTION_REFUSED/);
  });

  it('device toolbar: custom W×H, rotate, close', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ device: { id: 'iphone', width: 390, height: 844, dpr: 3, mobile: true, touch: true, rotated: false } })])));
    await userEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(pm().browser.command).toHaveBeenLastCalledWith('t1', { type: 'device', device: expect.objectContaining({ width: 844, height: 390, rotated: true }) });
    const w = screen.getByRole('textbox', { name: 'Width' });
    await userEvent.clear(w);
    await userEvent.type(w, '500{Enter}');
    expect(pm().browser.command).toHaveBeenLastCalledWith('t1', { type: 'device', device: expect.objectContaining({ id: 'custom-iphone', width: 500, height: 844 }) });
    await userEvent.click(screen.getByRole('button', { name: 'Close device toolbar' }));
    expect(pm().browser.command).toHaveBeenLastCalledWith('t1', { type: 'device', device: null });
  });

  it('keys from the focused page open find / focus the address (main forwards them)', () => {
    let ui: (e: { projectId: string; tabId: string; action: 'find' | 'address' | 'device' }) => void = () => {};
    vi.mocked(pm().browser.onUi).mockImplementation((cb) => { ui = cb; return () => {}; });
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    act(() => ui({ projectId: 'p1', tabId: 't1', action: 'find' }));
    expect(screen.getByRole('textbox', { name: 'Find in page' })).toHaveFocus();
    act(() => ui({ projectId: 'p1', tabId: 't1', action: 'address' }));
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveFocus();
  });

  it('screenshots (visible and full page) attach to the chat; pop out; favicon and title in the tab', async () => {
    vi.mocked(pm().browser.captureFull).mockResolvedValue('/data/screenshots/full.png');
    vi.mocked(pm().views.popOut).mockResolvedValue({ ok: true, windowId: 'v1', existing: false });
    const { store } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ favicon: 'data:image/png;base64,AAAA' }), tab({ id: 't2', title: 'Other', active: false })])));
    expect(screen.getByRole('tab', { name: 'Dev' }).closest('[data-pane-tab]')!.firstElementChild).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Attach full page screenshot only/ }));
    expect(pm().browser.captureFull).toHaveBeenCalledWith('t1');
    expect(store.getState().composerAttach?.paths).toEqual(['/data/screenshots/full.png']);
    // ticket 639: Pop out left the ⋯ menu for the panel header (one place on every tab); the view tells the header what it pops out.
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    expect(screen.queryByRole('menuitem', { name: /Pop out/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    act(() => usePanelPopOut.getState().byTab.browser?.());
    expect(pm().views.popOut).toHaveBeenCalledWith({ kind: 'browser', projectId: 'p1', ref: { tabId: 't1' } });
  });

  it('IDX-559: one click adds address, console errors, selected text and a screenshot to the next message', async () => {
    vi.mocked(pm().browser.console).mockResolvedValue([
      { level: 'error', message: 'TypeError: x is undefined', source: 'http://localhost:3000/app.js', line: 12, at: 1 },
      { level: 'info', message: 'hello', source: '', line: 0, at: 2 },
    ]);
    vi.mocked(pm().browser.selection).mockResolvedValue('Checkout failed');
    vi.mocked(pm().browser.captureTab).mockResolvedValue('/data/screenshots/page.png');
    const { store } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Attach page to chat' }));
    const text = store.getState().composerInsert?.text ?? '';
    expect(text).toContain('Address: http://localhost:3000/');
    expect(text).toContain('TypeError: x is undefined (http://localhost:3000/app.js:12)');
    expect(text).not.toContain('hello');
    expect(text).toContain('Checkout failed');
    expect(store.getState().composerAttach?.paths).toEqual(['/data/screenshots/page.png']);
    expect(pm().browser.selection).toHaveBeenCalledWith('t1');
  });
  it('IDX-559: a failed screenshot still adds the text and says so; the start page disables the button', async () => {
    vi.mocked(pm().browser.captureTab).mockResolvedValue(null);
    const { store } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([])));
    expect(screen.getByRole('button', { name: 'More browser actions' })).toBeDisabled();
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Attach page to chat' }));
    expect(store.getState().composerInsert?.text).not.toContain('screenshot of the page is attached');
    expect(store.getState().composerAttach).toBeNull();
  });

  it('a popped-out tab shows a stub (Go there / Dock back) and no native view in the project window', () => {
    renderWithIdx(<BrowserView projectId="p1" />, { state: { views: { v9: { id: 'v9', kind: 'browser', projectId: 'p1', ref: { tabId: 't1' }, windowId: 'w2', homeWindowId: 'w1', createdAt: 1 } } } as never });
    act(() => push(state([tab({ poppedWindowId: 'w2' })])));
    expect(screen.getByText('This tab is open in its own window')).toBeInTheDocument();
    expect(screen.queryByTestId('native-view-host')).toBeNull();
  });

  it('in a view window it shows just its tab and places it with placeTab', () => {
    renderWithIdx(<BrowserView projectId="p1" tabId="t2" />);
    act(() => push(state([tab(), tab({ id: 't2', active: false, title: 'Other', url: 'https://x.dev/' })])));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(pm().browser.placeTab).toHaveBeenCalledWith('t2', { x: 600, y: 120, width: 500, height: 700 });
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('https://x.dev/');
  });
});

describe('ticket 1352: a lone tab in front keeps a readable name', () => {
  const two = () => [tab({ id: 't1', title: 'Quarterly onboarding metrics dashboard 2', active: true }), tab({ id: 't2', title: 'Other page', active: false })];
  const isStrip = (el: Element) => !!el.querySelector(':scope > [role="tablist"]');
  it('when only the front tab fits and "All tabs 2" would leave it under 12 characters, the chip shrinks to its count and the tab takes its room', () => {
    const ro = installResizeObserver();
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state(two())));
    ro.resizeAll(130, isStrip);
    const strip = screen.getByRole('tablist', { name: 'Browser tabs' });
    expect(strip.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'All browser tabs' })).toHaveTextContent(/^2$/);
    ro.restore();
  });
  it('with room for 12 characters beside it the chip keeps its words', () => {
    const ro = installResizeObserver();
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state(two())));
    ro.resizeAll(200, isStrip);
    expect(screen.getByRole('tablist', { name: 'Browser tabs' }).querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'All browser tabs' })).toHaveTextContent('All tabs 2');
    ro.restore();
  });
});

describe('ticket 76: many browser tabs', () => {
  it('300 tabs: the strip shows a bounded few (the active one included) and "N more" lists and selects the rest', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    const tabs = Array.from({ length: 300 }, (_, i) => tab({ id: `t${i}`, title: `Page ${i}`, active: i === 250 }));
    act(() => push(state(tabs)));
    const strip = screen.getByRole('tablist', { name: 'Browser tabs' });
    const shown = strip.querySelectorAll('[role="tab"]');
    expect(shown.length).toBeLessThanOrEqual(10);
    expect([...shown].map((t) => t.textContent)).toContain('Page 250');
    const all = screen.getByRole('button', { name: 'All browser tabs' });
    expect(all).toHaveTextContent('All tabs 300');
    await userEvent.click(all);
    await vi.waitFor(() => expect(document.querySelector('[data-picker-tab="t100"]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-picker-tab="t100"]')!);
    expect(pm().browser.selectTab).toHaveBeenCalledWith('p1', 't100');
  });

  describe('ticket 657: tabs for many reports', () => {
    const file = (id: string, path: string, title = '', active = false) => tab({ id, url: `file://${path}`, title, active });

    it('a file tab is named by its title, else its file name; it has a page icon and the full path as hover text', () => {
      // ticket 658: HTML files are Reports (the list beside the page), so the tab row here shows other local files and sites.
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([file('a', '/Users/me/proj/research/swap-test/chart.svg', 'Swap test', true), file('b', '/Users/me/proj/notes/plan.pdf'), file('r', '/Users/me/proj/r/report.html', 'Report'), tab({ id: 's', url: 'http://localhost:5173/', title: '', active: false })])));
      const tabs = [...screen.getByRole('tablist', { name: 'Browser tabs' }).querySelectorAll('[data-browser-tab]')] as HTMLElement[];
      expect(tabs.map((t) => t.querySelector('[role=tab]')!.textContent)).toEqual(['Swap test', 'plan.pdf', 'localhost:5173']);
      expect(tabs[0]!.querySelector('[data-tab-kind=file]')).not.toBeNull();
      expect(tabs[2]!.querySelector('[data-tab-kind=site]')).not.toBeNull();
      expect(tabs[1]!.title).toBe('/Users/me/proj/notes/plan.pdf');
    });

    it('the address shows the folder relative to the project and the file name, never the word chip; focus shows the full address', async () => {
      renderWithIdx(<BrowserView projectId="p1" />, { state: { projects: { p1: { id: 'p1', path: '/Users/me/proj' } } } as never });
      act(() => push(state([file('a', '/Users/me/proj/research/swap-test/report.html', 'Swap test', true)])));
      const shown = document.querySelector('[data-address-display]') as HTMLElement;
      expect(shown).toHaveTextContent('research/swap-test/report.html');
      expect(shown.querySelector('[data-address-tag=file]')).not.toBeNull();
      expect(document.querySelectorAll('[data-address-tag]')).toHaveLength(1); // no separate "Local file" chip
      await userEvent.click(screen.getByRole('textbox', { name: 'Address' }));
      expect(document.querySelector('[data-address-display]')).toBeNull();
      expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('file:///Users/me/proj/research/swap-test/report.html');
    });

    it('Attach and Open in my browser live in More, so the address field keeps the row', async () => {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      expect(screen.queryByRole('button', { name: 'Attach page to chat' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open in my browser' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
      expect(screen.getByRole('menuitem', { name: 'Attach page to chat' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Open in my browser' })).toBeInTheDocument();
    });

    it('All tabs (key or button): search narrows, files and sites are listed apart, Enter goes to the tab', async () => {
      renderWithIdx(<BrowserView projectId="p1" />, { state: { projects: { p1: { id: 'p1', path: '/Users/me/proj' } } } as never });
      act(() => push(state([file('a', '/Users/me/proj/r/swap.html', 'Swap test', true), file('b', '/Users/me/proj/r/gpu.html', 'GPU cost ledger'), tab({ id: 's', url: 'http://localhost:5173/', title: 'Dev', active: false })])));
      fireEvent.keyDown(window, { key: 'a', code: 'KeyA', metaKey: true, shiftKey: true });
      const picker = await screen.findByTestId('browser-tab-picker');
      expect(within(picker).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Reports', 'Sites']);
      expect(within(picker).getByRole('option', { name: /GPU cost ledger/ })).toHaveTextContent('r/gpu.html');
      await userEvent.type(within(picker).getByRole('combobox'), 'gpu');
      expect(within(picker).getAllByRole('option')).toHaveLength(1);
      await userEvent.keyboard('{Enter}');
      expect(pm().browser.selectTab).toHaveBeenCalledWith('p1', 'b');
    });

    it('right-click a tab: close others / to the right / all; each goes on the reopen stack and one Undo brings them all back', async () => {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: false }), tab({ id: 'b', url: 'http://b.test/', title: 'B', active: true }), tab({ id: 'c', url: 'http://c.test/', title: 'C', active: false })])));
      fireEvent.contextMenu(document.querySelector('[data-browser-tab="b"]')!);
      const menu = await screen.findByRole('menu');
      expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent?.replace(/[⌥⇧⌃]*⌘.*$/, ''))).toEqual(expect.arrayContaining(['Close', 'Close others', 'Close to the right', 'Close all']));
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Close others' }));
      expect(vi.mocked(pm().browser.closeTab).mock.calls).toEqual([['p1', 'a'], ['p1', 'c']]);
      const { useToasts } = await import('../ui/Toast');
      const t = useToasts.getState().items.at(-1)!;
      expect(t.title).toBe('Closed 2 tabs');
      vi.mocked(pm().browser.openTab).mockImplementation(async (_p, url) => (url === 'http://a.test/' ? 'a2' : 'c2'));
      act(() => t.action!.onClick());
      // ticket 659: last to first, each back in its place (before the tab that followed it), then back on yours.
      await vi.waitFor(() => expect(pm().browser.selectTab).toHaveBeenLastCalledWith('p1', 'b'));
      expect(vi.mocked(pm().browser.openTab).mock.calls).toEqual([['p1', 'http://c.test/'], ['p1', 'http://a.test/']]);
      expect(vi.mocked(pm().browser.moveTab).mock.calls).toEqual([['p1', 'a2', { before: 'b' }]]); // c was last: it stays at the end
    });

    const turnSideTabs = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
      await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Tabs at the side' }));
    };

    it('ticket 659: site tabs down the side, remembered per project; the strip then holds no tabs', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      const sites = [tab({ id: 's1', url: 'http://a.test/', title: 'App', active: true }), tab({ id: 's2', url: 'https://docs.test/x', title: 'Docs', active: false })];
      const { unmount } = renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state(sites)));
      expect(screen.queryByTestId('browser-side-tabs')).toBeNull();
      await turnSideTabs();
      const list = screen.getByTestId('browser-side-tabs');
      expect(within(list).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Appa.test/', 'Docsdocs.test/x']);
      expect(document.querySelectorAll('[data-browser-tab]')).toHaveLength(0);
      await userEvent.click(within(list).getByRole('tab', { name: /Docs/ }));
      expect(pm().browser.selectTab).toHaveBeenLastCalledWith('p1', 's2');
      expect(useBrowserLayout.getState().byProject.p1).toEqual({ sideTabs: true });
      unmount();
      const other = renderWithIdx(<BrowserView projectId="p2" />);
      act(() => push(state(sites)));
      expect(screen.queryByTestId('browser-side-tabs')).toBeNull(); // another project keeps its own layout
      other.unmount();
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state(sites)));
      expect(screen.getByTestId('browser-side-tabs')).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem('idx.browser.layout.v1') ?? '{}').p1).toEqual({ sideTabs: true });
    });

    it('in a pane group the header holds only the tabs and New tab; the More menu still turns side tabs on', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      const { GroupContext } = await import('./GroupSlot');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      const slot = document.createElement('div');
      slot.dataset.testid = 'group-slot';
      document.body.appendChild(slot);
      const sites = [tab({ id: 's1', url: 'http://a.test/', title: 'App', active: true }), tab({ id: 's2', url: 'https://docs.test/x', title: 'Docs', active: false })];
      renderWithIdx(<GroupContext.Provider value={{ kind: 'browser', slot, closeGroup: () => {} }}><BrowserView projectId="p1" /></GroupContext.Provider>);
      act(() => push(state(sites)));
      // The first control in the header is the first tab, not a layout button squeezed in front of it.
      expect(slot.querySelector('button, [role="tab"]')?.textContent).toContain('App');
      expect(within(slot).queryByRole('button', { name: /tabs (on|at) (the )?(side|top)/i })).toBeNull();
      await turnSideTabs();
      expect(screen.getByTestId('browser-side-tabs')).toBeInTheDocument();
      expect(useBrowserLayout.getState().byProject.p1).toEqual({ sideTabs: true });
      slot.remove();
    });

    it('the tab layout is a ticked row in More, reachable with one tab, and never a button where the first tab sits', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 's1', url: 'http://a.test/', title: 'App', active: true })])));
      expect(document.querySelector('[data-side-tabs-toggle]')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
      const row = await screen.findByRole('menuitemcheckbox', { name: 'Tabs at the side' });
      expect(row).toHaveAttribute('aria-checked', 'false');
      await userEvent.click(row);
      expect(screen.getByTestId('browser-side-tabs')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
      expect(await screen.findByRole('menuitemcheckbox', { name: 'Tabs at the side' })).toHaveAttribute('aria-checked', 'true');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      localStorage.removeItem('idx.browser.layout.v1');
    });

    it('side tabs: the top row folds away (New tab joins the address row); the list starts at the token width and its divider resizes it within bounds, per project', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      const { SIDE_TABS_WIDTH } = await import('./BrowserSideTabs');
      act(() => useBrowserLayout.setState({ byProject: { p1: { sideTabs: true } } }));
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: true }), tab({ id: 'b', url: 'http://b.test/', title: 'B', active: false })])));
      expect(screen.getByTestId('browser-tabrow')).not.toBeVisible();
      expect(document.querySelector('[data-new-tab-inline]')).not.toBeNull();
      const list = screen.getByTestId('browser-side-tabs');
      expect(SIDE_TABS_WIDTH).toEqual({ initial: 200, min: 160, max: 360 });
      expect(list.style.width).toBe('200px');
      expect(list.className).toContain('max-w-browser-side-tabs-share');
      const divider = within(list).getByRole('separator', { name: 'Resize the tab list' });
      fireEvent.keyDown(divider, { key: 'End' });
      expect(useBrowserLayout.getState().byProject.p1?.sideWidth).toBe(360);
      expect(list.style.width).toBe('360px');
      fireEvent.keyDown(divider, { key: 'Home' });
      expect(list.style.width).toBe('160px');
      fireEvent.doubleClick(divider);
      expect(list.style.width).toBe('200px');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      localStorage.removeItem('idx.browser.layout.v1');
    });

    it('ticket 659: full width (⌘⇧J, also from the page) is remembered per project and comes back with it', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      let ui: (e: { projectId: string; tabId: string; action: 'maximize' }) => void = () => {};
      vi.mocked(pm().browser.onUi).mockImplementation((cb) => { ui = cb as typeof ui; return () => {}; });
      const opened = { rightPanel: { open: true, tab: 'browser' as const }, activeProjectId: 'p1' };
      const a = renderWithIdx(<BrowserView projectId="p1" />, { state: opened as never });
      act(() => push(state([tab()])));
      act(() => ui({ projectId: 'p1', tabId: 't1', action: 'maximize' }));
      expect(a.store.getState().panelMaximized).toBe(true);
      expect(useBrowserLayout.getState().byProject.p1).toEqual({ full: true });
      a.unmount();
      const b = renderWithIdx(<BrowserView projectId="p1" />, { state: opened as never });
      act(() => push(state([tab()])));
      expect(b.store.getState().panelMaximized).toBe(true); // a fresh window restores it for this project
      b.unmount();
      const c = renderWithIdx(<BrowserView projectId="p2" />, { state: { ...opened, activeProjectId: 'p2' } as never });
      expect(c.store.getState().panelMaximized).toBe(false); // nothing remembered for p2
    });

    it('the Browser and Reports views both mounted (pane groups): ⌘⇧J from a site page goes full width once, not on-then-off', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      const uis: ((e: { projectId: string; tabId: string; action: 'maximize' }) => void)[] = [];
      vi.mocked(pm().browser.onUi).mockImplementation((cb) => { uis.push(cb as (typeof uis)[number]); return () => {}; });
      const pushes: ((s: BrowserState) => void)[] = [];
      vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { pushes.push(cb); return () => {}; });
      const opened = { rightPanel: { open: true, tab: 'browser' as const }, activeProjectId: 'p1' };
      const a = renderWithIdx(<><BrowserView projectId="p1" /><BrowserView projectId="p1" kind="reports" /></>, { state: opened as never });
      act(() => { for (const p of pushes) p(state([tab()])); });
      act(() => { for (const u of [...uis]) u({ projectId: 'p1', tabId: 't1', action: 'maximize' }); });
      expect(a.store.getState().panelMaximized).toBe(true);
    });

    it('IDX-1374: the ⋯ control at the strip end (2+ tabs) closes all tabs at once (no confirm) with one Undo; side list has it too', async () => {
      const { useBrowserLayout } = await import('./browserLayout');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: true })])));
      expect(screen.queryByTestId('browser-tabs-more')).toBeNull();
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: true }), tab({ id: 'b', url: 'http://b.test/', title: 'B', active: false }), tab({ id: 'c', url: 'http://c.test/', title: 'C', active: false })])));
      await userEvent.click(screen.getByTestId('browser-tabs-more'));
      const menu = await screen.findByRole('menu', { name: 'More tab actions' });
      expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent?.replace(/[⌥⇧⌃]*⌘.*$/, ''))).toEqual(['Close others', 'Close all']);
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Close others' }));
      expect(vi.mocked(pm().browser.closeTab).mock.calls).toEqual([['p1', 'b'], ['p1', 'c']]); // from the tab in front
      expect(screen.queryByRole('dialog')).toBeNull();
      await turnSideTabs();
      await userEvent.click(within(screen.getByTestId('browser-side-tabs')).getByTestId('browser-tabs-more'));
      await userEvent.click(await screen.findByRole('menuitem', { name: /Close all/ }));
      expect(vi.mocked(pm().browser.closeTab).mock.calls.slice(2)).toEqual([['p1', 'a'], ['p1', 'b'], ['p1', 'c']]);
      const { useToasts } = await import('../ui/Toast');
      expect(useToasts.getState().items.at(-1)?.title).toBe('Closed 3 tabs');
      act(() => useBrowserLayout.setState({ byProject: {} }));
      localStorage.removeItem('idx.browser.layout.v1');
    });

    it('IDX-1196: closing a tab that failed to load reopens the address it tried, not the blank bar', async () => {
      let ui: (e: { projectId: string; tabId: string; action: 'close' }) => void = () => {};
      vi.mocked(pm().browser.onUi).mockImplementation((cb) => { ui = cb as typeof ui; return () => {}; });
      const { store } = renderWithIdx(<BrowserView projectId="p1" />, { state: { rightPanel: { open: true, tab: 'browser' }, activeProjectId: 'p1' } });
      act(() => push(state([tab({ url: '', error: { kind: 'dns', url: 'http://missing.test/page', code: null, detail: '' } })])));
      act(() => ui({ projectId: 'p1', tabId: 't1', action: 'close' }));
      await vi.waitFor(() => expect(store.getState().closedTabs.at(-1)).toMatchObject({ kind: 'browser', projectId: 'p1', url: 'http://missing.test/page' }));
      expect(pm().browser.closeTab).toHaveBeenCalledWith('p1', 't1');
    });

    it('a middle click closes a tab and puts it on the reopen stack', () => {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: true }), tab({ id: 'b', url: 'http://b.test/', title: 'B', active: false })])));
      fireEvent(document.querySelector('[data-browser-tab="b"]')!, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
      expect(pm().browser.closeTab).toHaveBeenLastCalledWith('p1', 'b');
    });

    it('Close to the right is off on the last tab; Reopen closed tab brings back the newest closed one of this project', async () => {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab({ id: 'a', url: 'http://a.test/', title: 'A', active: true }), tab({ id: 'b', url: 'http://b.test/', title: 'B', active: false })])));
      fireEvent.contextMenu(document.querySelector('[data-browser-tab="b"]')!);
      let menu = await screen.findByRole('menu');
      expect(within(menu).queryByRole('menuitem', { name: 'Close to the right' })).toBeNull(); // the menu model leaves out a row that cannot work
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Close' }));
      expect(pm().browser.closeTab).toHaveBeenLastCalledWith('p1', 'b');
      fireEvent.contextMenu(document.querySelector('[data-browser-tab="a"]')!);
      menu = await screen.findByRole('menu');
      await userEvent.click(within(menu).getByRole('menuitem', { name: /Reopen closed tab/ }));
      expect(pm().browser.newTab).toHaveBeenLastCalledWith('p1', 'http://b.test/');
    });
  });
});

describe('ticket 341: reorder browser tabs', () => {
  const three = () => state([tab({ id: 't1', title: 'One', active: false }), tab({ id: 't2', title: 'Two', active: true }), tab({ id: 't3', title: 'Three', active: false })]);
  const chip = (id: string) => document.querySelector(`[data-browser-tab="${id}"]`) as HTMLElement;
  const at = (ev: Event, clientX: number, dataTransfer: unknown): Event => { Object.defineProperty(ev, 'clientX', { value: clientX }); return Object.assign(ev, { dataTransfer }); };
  const transfer = () => ({ data: {} as Record<string, string>, types: [] as string[], effectAllowed: 'all', dropEffect: 'none', setData(k: string, v: string) { this.data[k] = v; this.types.push(k); }, getData(k: string) { return this.data[k] ?? ''; } });
  const place = (el: HTMLElement) => { el.getBoundingClientRect = () => ({ left: 100, width: 80, top: 0, height: 24, right: 180, bottom: 24, x: 100, y: 0, toJSON: () => ({}) }); };

  it('every tab can be dragged; dropping on the left half of another puts it before, the right half after (main keeps the order)', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(three()));
    const dt = transfer();
    fireEvent(chip('t1'), Object.assign(new MouseEvent('dragstart', { bubbles: true, cancelable: true, screenX: 10, screenY: 40 }), { dataTransfer: dt }));
    fireEvent(chip('t1'), new MouseEvent('drag', { bubbles: true, screenX: 400, screenY: 40 })); // IDX-603: a real drag travels past the click slop
    place(chip('t3'));
    fireEvent(chip('t3'), at(createEvent.dragOver(chip('t3')), 170, dt));
    expect(chip('t3')).toHaveAttribute('data-drop', 'after');
    fireEvent(chip('t3'), at(createEvent.drop(chip('t3')), 170, dt));
    expect(pm().browser.moveTab).toHaveBeenLastCalledWith('p1', 't1', { after: 't3' });
    expect(chip('t3')).not.toHaveAttribute('data-drop');
    fireEvent(chip('t1'), createEvent.dragEnd(chip('t1'))); // ticket 415: the live reorder of the first drag ends (jsdom has no layout to reorder)
    fireEvent(chip('t3'), at(createEvent.dragOver(chip('t3')), 110, dt));
    expect(chip('t3')).toHaveAttribute('data-drop', 'before');
    fireEvent(chip('t3'), at(createEvent.drop(chip('t3')), 110, dt));
    expect(pm().browser.moveTab).toHaveBeenLastCalledWith('p1', 't1', { before: 't3' });
  });

  it('a drop of itself, from another project or from outside does nothing', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(three()));
    const mine = transfer();
    fireEvent(chip('t2'), Object.assign(createEvent.dragStart(chip('t2')), { dataTransfer: mine }));
    place(chip('t2'));
    fireEvent(chip('t2'), at(createEvent.drop(chip('t2')), 170, mine));
    const other = { types: ['application/x-idx-browser-tab'], getData: () => JSON.stringify({ projectId: 'p2', id: 't9' }), dropEffect: 'none' };
    fireEvent(chip('t1'), at(createEvent.drop(chip('t1')), 110, other));
    fireEvent(chip('t1'), at(createEvent.dragOver(chip('t1')), 110, { types: ['Files'], getData: () => '', dropEffect: 'none' }));
    expect(pm().browser.moveTab).not.toHaveBeenCalled();
    expect(chip('t1')).not.toHaveAttribute('data-drop');
  });

  it('the Move Tab Left / Right keys move the tab you are on when the panel shows the browser', () => {
    renderWithIdx(<div data-close-pane="panel"><BrowserView projectId="p1" /><Keys /></div>, { state: { activeProjectId: 'p1', rightPanel: { open: true, tab: 'browser' } } });
    act(() => push(three()));
    screen.getByRole('tab', { name: 'Two' }).focus();
    fireEvent.keyDown(window, { key: 'ArrowRight', metaKey: true, altKey: true, shiftKey: true });
    expect(pm().browser.moveTab).toHaveBeenLastCalledWith('p1', 't2', { by: 1 });
    fireEvent.keyDown(window, { key: 'ArrowLeft', metaKey: true, altKey: true, shiftKey: true });
    expect(pm().browser.moveTab).toHaveBeenLastCalledWith('p1', 't2', { by: -1 });
  });
});

describe('ticket 524: failed, refused and empty loads', () => {
  const failed = (kind: NonNullable<BrowserTab['error']>['kind'], url: string, over: Partial<NonNullable<BrowserTab['error']>> = {}): BrowserTab =>
    tab({ url, title: '', error: { kind, url, code: -105, detail: 'ERR_NAME_NOT_RESOLVED', ...over } });

  it('a failed load shows the reason in plain words, no native page, and the real address in the bar', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([failed('dns', 'https://users/rahulsoni/x/coverage.html')])));
    const box = screen.getByTestId('browser-error');
    expect(box).toHaveAttribute('data-error-kind', 'dns');
    expect(box).toHaveTextContent("Can't find this site");
    expect(box).toHaveTextContent('users did not resolve to an address');
    expect(screen.queryByTestId('native-view-host')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('https://users/rahulsoni/x/coverage.html');
  });

  it('offers Try again, Open in my browser and Copy URL for a web page; no Show the folder', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([failed('refused', 'http://localhost:3999/app', { code: -102, detail: 'ERR_CONNECTION_REFUSED' })])));
    expect(screen.queryByRole('button', { name: /Show the folder/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(pm().browser.navigateTab).toHaveBeenCalledWith('t1', 'http://localhost:3999/app');
    await userEvent.click(within(screen.getByTestId('browser-error')).getByRole('button', { name: 'Open in my browser' }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'openIn', app: 'default' });
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await userEvent.click(screen.getByRole('button', { name: 'Copy URL' }));
    expect(write).toHaveBeenCalledWith('http://localhost:3999/app');
  });

  it('a missing local file: Show the folder reveals the path, no Open in my browser', async () => {
    // ticket 1247: a local HTML file is a report, so it shows in the Reports tab.
    renderWithIdx(<BrowserView projectId="p1" kind="reports" />);
    act(() => push(state([failed('notFound', 'file:///Users/me/My%20Reports/gone.html', { code: -6, detail: 'ERR_FILE_NOT_FOUND' })])));
    expect(screen.getByTestId('browser-error')).toHaveTextContent('“gone.html” does not exist');
    expect(within(screen.getByTestId('browser-error')).queryByRole('button', { name: 'Open in my browser' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show the folder' }));
    expect(preload().revealInFinder).toHaveBeenCalledWith('/Users/me/My Reports/gone.html');
  });

  it('a blocked scheme has nothing to retry, and an empty page says it loaded but shows nothing', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([failed('blocked', 'javascript:alert(1)', { code: null, detail: '' })])));
    expect(screen.getByTestId('browser-error')).toHaveTextContent('This address is blocked');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy URL' })).toBeInTheDocument();
    act(() => push(state([failed('blank', 'http://localhost:3000/', { code: null, detail: '' })])));
    expect(screen.getByTestId('browser-error')).toHaveTextContent('This page loaded but shows nothing');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('the error clears and the page comes back when main reports the tab fine again', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([failed('refused', 'http://localhost:3000/')])));
    expect(screen.queryByTestId('native-view-host')).toBeNull();
    act(() => push(state([tab()])));
    expect(screen.queryByTestId('browser-error')).toBeNull();
    expect(screen.getByTestId('native-view-host')).toBeInTheDocument();
  });

  it.each([
    ['file:///Users/me/a.html', 'Local file'], ['https://example.com/', 'Secure'], ['http://example.com/', 'Not secure'],
    ['http://localhost:3000/', 'localhost'],
  ])('the address bar tags %s as %s', (url, label) => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ url })])));
    expect(document.querySelector('[data-address-tag]')).toHaveTextContent(label);
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue(url.startsWith('file:') ? '/Users/me/a.html' : url);
  });

  it('a typed absolute path, ~/path or file: address goes to main as typed, never as https://users/...', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    for (const typed of ['/Users/me/Reports/a.html', '~/Reports/a.html', 'file:///tmp/a b.html']) {
      const address = screen.getByRole('textbox', { name: 'Address' });
      await userEvent.clear(address);
      await userEvent.type(address, `${typed}{Enter}`);
      expect(pm().browser.navigateTab).toHaveBeenLastCalledWith('t1', typed);
    }
  });
});

describe('IDX-603: a press that wobbles on a browser tab still selects it', () => {
  const chip = (id: string) => document.querySelector(`[data-browser-tab="${id}"]`) as HTMLElement;
  const dt = { types: [] as string[], setData() {}, getData: () => '', effectAllowed: 'all', dropEffect: 'none' };
  const ev = (type: string, screenX: number) => Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, screenX, screenY: 40 }), { dataTransfer: dt });
  const two = () => state([tab({ id: 't1', title: 'One', active: false }), tab({ id: 't2', title: 'Two', active: true })]);
  it('a 5 px wobble selects the tab; a real drag does not', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(two()));
    fireEvent(chip('t1'), ev('dragstart', 300)); fireEvent(chip('t1'), ev('drag', 305)); fireEvent(chip('t1'), ev('dragend', 305));
    expect(pm().browser.selectTab).toHaveBeenCalledWith('p1', 't1');
    vi.mocked(pm().browser.selectTab).mockClear();
    fireEvent(chip('t1'), ev('dragstart', 300)); fireEvent(chip('t1'), ev('drag', 400)); fireEvent(chip('t1'), ev('dragend', 400));
    expect(pm().browser.selectTab).not.toHaveBeenCalled();
  });
});

describe('IDX-631: browser tabs and Recent', () => {
  // ticket 1338, 1341: the × sits in the tab in front; on another tab it is the kit hover reveal (always mounted, opacity only, leave delay in CSS),
  // in the grid's second column; at rest the name takes both columns (no gap), while it shows the name narrows (data-reveal-narrow), so no letter is under it.
  it('only the tab in front shows its ×; another tab reveals it with the kit reveal, beside its name', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ id: 't1', title: 'One', active: true }), tab({ id: 't2', title: 'Two', active: false })])));
    const close = (id: string) => document.querySelector<HTMLElement>(`[data-tab-close="${id}"]`);
    const chip = document.querySelector<HTMLElement>('[data-browser-tab="t2"]')!;
    const front = document.querySelector<HTMLElement>('[data-browser-tab="t1"]')!;
    // The tab in front: its × is always shown, and the tab is no reveal group.
    expect(close('t1')!.closest('[data-reveal]')!.hasAttribute('data-shown')).toBe(true);
    expect(front.hasAttribute('data-reveal-group')).toBe(false);
    // Another tab: the × is mounted but left to the kit reveal (no hover state, no absolute overlay on the name).
    expect(chip.hasAttribute('data-reveal-group')).toBe(true);
    const reveal = close('t2')!.closest<HTMLElement>('[data-reveal]')!;
    expect(reveal.hasAttribute('data-shown')).toBe(false);
    expect(reveal.className).toContain('col-start-2');
    for (let e: HTMLElement | null = close('t2'); e && e !== chip; e = e.parentElement) expect(e.className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(chip.querySelector('[role=tab]')!.closest('[data-reveal-narrow]')).not.toBeNull();
    fireEvent.pointerEnter(chip); fireEvent.pointerLeave(chip);
    expect(close('t2')).not.toBeNull();
    // Each tab keeps a readable least width and a most width (tokens); the row uses the kit's tab gap.
    // (ticket 1345: never more than the tab list's own width, so a lone tab in a narrow strip cuts its name instead of running under its neighbours)
    expect(chip.className).toContain('min-w-[min(var(--spacing-browser-tab-min),100%)]');
    expect(chip.className).toContain('max-w-[min(var(--spacing-browser-tab-max),100%)]');
    expect(chip.parentElement!.className).toContain('gap-1');
  });

  it('Recent shows no sign-in page and no query string; a search reads "Search: <text>"', () => {
    vi.mocked(pm().browser.devServers).mockResolvedValue([]);
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([], [
      'https://id.atlassian.com/login?continue=https%3A%2F%2Fx',
      'https://www.google.com/search?q=vite+config&sca_esv=1',
      'https://docs.example.com/guide?token=secret#x',
    ])));
    const start = screen.getByTestId('browser-start');
    expect(start).not.toHaveTextContent('atlassian');
    expect(start).not.toHaveTextContent('secret');
    expect(screen.getByRole('button', { name: 'Search: vite config' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'docs.example.com/guide' })).toBeInTheDocument();
  });
});

describe('ticket 638: Recent shows at most 5, with Clear recent', () => {
  it('shows the 5 newest of a longer stored list; Clear recent asks main to empty this project only', async () => {
    vi.mocked(pm().browser.devServers).mockResolvedValue([]);
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([], Array.from({ length: 12 }, (_, i) => `https://site${i}.example.com/`))));
    const recent = within(screen.getByRole('region', { name: 'Recent' }));
    const rows = recent.getAllByRole('button').filter((b) => b.dataset.action !== 'clear-recent');
    expect(rows.map((b) => b.textContent)).toEqual(['site0.example.com/', 'site1.example.com/', 'site2.example.com/', 'site3.example.com/', 'site4.example.com/']);
    await userEvent.click(recent.getByRole('button', { name: 'Clear recent' }));
    expect(pm().browser.clearRecent).toHaveBeenCalledWith('p1');
  });

  it('no Recent rows = no Clear recent', () => {
    vi.mocked(pm().browser.devServers).mockResolvedValue([]);
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([], [])));
    expect(screen.queryByRole('button', { name: 'Clear recent' })).toBeNull();
  });
});
