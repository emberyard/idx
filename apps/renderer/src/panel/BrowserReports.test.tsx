import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, within } from '@testing-library/react';
import { renderWithIdx } from '../test/render';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserReport, BrowserState, BrowserTab } from '../host/preload';
import { BrowserView } from './BrowserView';

const tab = (over: Partial<BrowserTab> = {}): BrowserTab => ({
  id: 't1', url: 'http://localhost:3000/', title: 'Dev', active: false, isLoading: false, canGoBack: false, canGoForward: false,
  favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: 1_000, ...over,
});
const state = (tabs: BrowserTab[]): BrowserState => ({ tabs, canGoBack: false, canGoForward: false, loading: false, recent: [] });
const NOW = Date.now();
const rep = (path: string, title: string, mtime: number): BrowserReport => ({ path, url: `file://${encodeURI(path)}`, title, mtime, gone: false });
const REPORTS = [
  rep('/Users/me/p/research/swap/report.html', 'Swap test', NOW - 2 * 60_000),
  rep('/Users/me/p/research/bench.html', 'L40S bench', NOW - 3_600_000),
  rep('/Users/me/p/research/cuts.html', 'Five cuts', NOW - 3 * 3_600_000),
];

let push: (s: BrowserState) => void = () => {};
let pushReports: (r: BrowserReport[]) => void = () => {};
beforeEach(() => {
  try { localStorage.clear(); } catch { /* none */ }
  vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
  vi.mocked(pm().browser.reports).mockResolvedValue(REPORTS);
  vi.mocked(pm().browser.onReports).mockImplementation((_p, cb) => { pushReports = cb; return () => {}; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const r = this.dataset.testid === 'native-view-host' ? { x: 600, y: 120, width: 500, height: 700 } : this.dataset.testid === 'browser-view' ? { x: 0, y: 0, width: 1000, height: 800 } : { x: 0, y: 0, width: 0, height: 0 };
    return { ...r, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const site = tab({ id: 's1', url: 'http://localhost:3000/', title: 'Dev server' });
const swap = tab({ id: 'r1', url: 'file:///Users/me/p/research/swap/report.html', title: 'Swap test', loadedAt: NOW });

describe('Reports tab and Browser tab (ticket 658, ticket 1247: a browser is a browser)', () => {
  const mount = async (tabs: BrowserTab[], kind: 'reports' | 'sites' = 'reports') => {
    const r = renderWithIdx(<BrowserView projectId="p1" kind={kind} />, { state: { projects: { p1: { id: 'p1', path: '/Users/me/p' } }, rightPanel: { open: true, tab: kind === 'reports' ? 'reports' : 'browser' } } as never });
    act(() => push(state(tabs)));
    await act(async () => { await Promise.resolve(); });
    return r;
  };

  it('the Browser tab is one strip of pages, with no Reports or Sites switch', async () => {
    await mount([{ ...site, active: false }, tab({ id: 's2', url: 'http://localhost:4000/', title: 'Docs' }), { ...swap, active: true }], 'sites');
    expect(screen.queryByRole('radio', { name: /Reports/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: /Sites/ })).toBeNull();
    const strip = screen.getByRole('tablist', { name: 'Browser tabs' });
    expect(within(strip).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Dev server', 'Docs', 'Swap test']);
    expect(within(strip).getByRole('tab', { name: 'Swap test' }).closest('[data-browser-tab]')?.querySelector('[data-tab-kind=file]')).not.toBeNull();
    expect(screen.queryByTestId('browser-reports')).toBeNull();
    expect(pm().browser.selectTab).not.toHaveBeenCalled();
  });

  it('a report coming to the front while the Browser tab is open stays a page tab', async () => {
    const { store } = await mount([{ ...site, active: true }, swap], 'sites');
    act(() => push(state([site, { ...swap, active: true }])));
    expect(store.getState().rightPanel.tab).not.toBe('reports');
    expect(screen.getByRole('tab', { name: 'Swap test' })).toBeInTheDocument();
  });

  it('closing the last report leaves the Reports tab on its list; a site that only came to the front does not move the panel', async () => {
    const { store } = await mount([site, { ...swap, active: true }]);
    act(() => push(state([{ ...site, active: true }])));
    expect(store.getState().rightPanel.tab).toBe('reports');
    expect(await screen.findByTestId('reports-body')).toBeInTheDocument();
  });

  it('opening the Reports tab on a site brings the open report to the front, not a new tab', async () => {
    await mount([{ ...site, active: true }, swap]);
    expect(pm().browser.selectTab).toHaveBeenCalledWith('p1', 'r1');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });

  it('Reports: grouped by folder, named by title, newest first; no site tab row', async () => {
    await mount([site, { ...swap, active: true }]);
    await screen.findByRole('list', { name: 'Reports' });
    expect(screen.queryByRole('tablist', { name: 'Browser tabs' })).toBeNull();
    const list = screen.getByRole('list', { name: 'Reports' });
    const groups = within(list).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['research/swap', 'research']);
    expect(within(groups[1]!).getAllByRole('listitem').map((r) => r.querySelector('button')?.textContent)).toEqual(['L40S bench1h', 'Five cuts3h']);
    expect(list.querySelector('[data-active]')?.getAttribute('data-report')).toBe('/Users/me/p/research/swap/report.html');
  });

  it('opening a report that is already open switches to its tab; one that is not opens a tab', async () => {
    await mount([site, { ...swap, active: true }, tab({ id: 'r2', url: 'file:///Users/me/p/research/bench.html', title: 'L40S bench', loadedAt: NOW })]);
    const list = await screen.findByRole('list', { name: 'Reports' });
    await userEvent.click(within(list).getByRole('button', { name: /^L40S bench/ }));
    expect(pm().browser.selectTab).toHaveBeenLastCalledWith('p1', 'r2');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    await userEvent.click(within(list).getByRole('button', { name: /^Five cuts/ }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/me/p/research/cuts.html');
  });

  it('search filters by name or folder', async () => {
    await mount([{ ...swap, active: true }]);
    const list = await screen.findByRole('list', { name: 'Reports' });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search reports' }), 'bench');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search reports' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search reports' }), 'zzz');
    expect(within(list).getByText('No report matches')).toBeInTheDocument();
  });

  it('a report changed on disk after its tab loaded gets a calm dot; one click reloads it', async () => {
    await mount([{ ...swap, active: true, loadedAt: NOW - 60_000 }]);
    await screen.findByRole('list', { name: 'Reports' });
    expect(screen.queryByTestId('report-changed')).toBeNull(); // the file is older than the load
    act(() => pushReports([{ ...REPORTS[0]!, mtime: NOW }, ...REPORTS.slice(1)]));
    const dot = await screen.findByTestId('report-changed');
    expect(dot.querySelector('span')?.className).toContain('bg-foreground');
    expect(dot.querySelector('span')?.className).not.toMatch(/warning|attn/);
    await userEvent.click(dot);
    expect(pm().browser.reloadTab).toHaveBeenCalledWith('r1');
  });

  it('Remove from list keeps the file, takes it off the list and closes its tab', async () => {
    await mount([site, { ...swap, active: true }]);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove from list: Swap test' }));
    expect(pm().browser.removeReport).toHaveBeenCalledWith('p1', '/Users/me/p/research/swap/report.html');
    expect(pm().browser.closeTab).toHaveBeenCalledWith('p1', 'r1');
  });

  it('beside an open report the list folds to a rail and remembers it', async () => {
    await mount([{ ...swap, active: true }]);
    await userEvent.click(await screen.findByRole('button', { name: 'Hide reports list' }));
    expect(screen.getByTestId('browser-reports')).toHaveAttribute('data-folded');
    expect(localStorage.getItem('idx.browserReports.open.p1')).toBe('0');
  });

  it('IDX-1196: a failed reports fetch stays empty and a live push still fills the list', async () => {
    const reasons: unknown[] = [];
    const onRej = (reason: unknown) => { reasons.push(reason); };
    process.on('unhandledRejection', onRej);
    vi.mocked(pm().browser.reports).mockRejectedValue(new Error('no reports'));
    try {
      await mount([{ ...site, active: true }]);
      expect(await screen.findByText('No reports yet')).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 0));
      expect(reasons).toEqual([]);
      act(() => pushReports(REPORTS));
      expect(await screen.findByRole('list', { name: 'Reports' })).toBeInTheDocument();
    } finally { process.off('unhandledRejection', onRej); }
  });

  it('no report open: the list is the whole tab (no address bar, no page); no reports at all: it says what Reports is for', async () => {
    await mount([{ ...site, active: true }]);
    await screen.findByTestId('reports-body');
    expect(screen.getByTestId('browser-reports')).toHaveAttribute('data-fill');
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
    vi.mocked(pm().browser.reports).mockResolvedValue([]);
    act(() => pushReports([]));
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
    expect(screen.getByText(/HTML pages an agent writes/)).toBeInTheDocument();
  });
});
