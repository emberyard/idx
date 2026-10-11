import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { Composer } from '../composer/Composer';
import { BrowserView } from './BrowserView';
import { detectDevServerUrl, useDevServerWatch } from './devServer';

describe('dev-server autodetect (audit Later)', () => {
  it('finds the last local URL a dev server prints, through ANSI colours, and ignores remote ones', () => {
    expect(detectDevServerUrl('  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m')).toBe('http://localhost:5173/');
    expect(detectDevServerUrl('ready on http://0.0.0.0:3000, also http://127.0.0.1:8080.')).toBe('http://127.0.0.1:8080');
    expect(detectDevServerUrl('Network: http://0.0.0.0:3000')).toBe('http://localhost:3000');
    expect(detectDevServerUrl('see https://example.com:443/docs')).toBeNull();
    expect(detectDevServerUrl('no url here')).toBeNull();
  });
  it('watches the project\'s terminals (URL split across chunks) and offers it in the Browser panel', async () => {
    const client = createFakeHost();
    function Watch() { useDevServerWatch(); return null; }
    let push: (s: BrowserState) => void = () => {};
    vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
    const { user, store } = renderWithIdx(<><Watch /><BrowserView projectId="p1" /></>, { client, state: { terminals: { p1: [{ id: 'term-1' }], p2: [{ id: 'term-2' }] } } });
    act(() => client.emit('terminal.data', { terminalId: 'term-2', offset: 0, data: 'http://localhost:4000' }));
    act(() => client.emit('terminal.data', { terminalId: 'term-1', offset: 0, data: 'VITE ready  ➜  Local: http://local' }));
    act(() => client.emit('terminal.data', { terminalId: 'term-1', offset: 30, data: 'host:5173/\r\n' }));
    expect(store.getState().devServers).toEqual({ p1: { url: 'http://localhost:5173/', dismissed: false }, p2: { url: 'http://localhost:4000', dismissed: false } });
    const banner = screen.getByRole('status', { name: 'Dev server' });
    expect(banner).toHaveTextContent('localhost:5173');
    await user.click(screen.getByRole('button', { name: 'Open http://localhost:5173/' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'http://localhost:5173/');
    // Once a tab shows it, the banner goes; dismissing hides it until another URL shows up.
    act(() => push({ tabs: [{ id: 't1', url: 'http://localhost:5173/', title: 'App', active: true }], canGoBack: false, canGoForward: false, loading: false }));
    expect(screen.queryByRole('status', { name: 'Dev server' })).toBeNull();
    act(() => push({ tabs: [{ id: 't1', url: 'https://docs.dev/', title: 'Docs', active: true }], canGoBack: false, canGoForward: false, loading: false }));
    await user.click(screen.getByRole('button', { name: 'Dismiss dev server' }));
    expect(screen.queryByRole('status', { name: 'Dev server' })).toBeNull();
    act(() => client.emit('terminal.data', { terminalId: 'term-1', offset: 50, data: 'http://localhost:5173/' }));
    expect(screen.queryByRole('status', { name: 'Dev server' })).toBeNull();
    act(() => client.emit('terminal.data', { terminalId: 'term-1', offset: 80, data: 'restarted on http://localhost:5174/' }));
    expect(screen.getByRole('status', { name: 'Dev server' })).toHaveTextContent('localhost:5174');
  });
});

describe('attach page screenshot (audit Later)', () => {
  it('captures the open page and attaches it to the composer', async () => {
    vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { cb({ tabs: [{ id: 't1', url: 'http://localhost:3000', title: 'Dev', active: true }], canGoBack: false, canGoForward: false, loading: false }); return () => {}; });
    vi.mocked(pm().browser.capture).mockResolvedValueOnce('/data/screenshots/page-1.png').mockResolvedValueOnce(null);
    const { user, store } = renderWithIdx(<><BrowserView projectId="p1" /><Composer /><ToastViewport /></>, { state: { activeProjectId: 'p1' } });
    await user.click(screen.getByRole('button', { name: 'Attach page screenshot to chat' }));
    expect(pm().browser.capture).toHaveBeenCalledWith('p1');
    expect(await screen.findByRole('img', { name: 'page-1.png' })).toBeInTheDocument();
    expect(store.getState().composerAttach).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Attach page screenshot to chat' }));
    expect(await screen.findByText("Couldn't capture the page")).toBeInTheDocument();
  });
  it('is disabled with no page open', () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    expect(screen.getByRole('button', { name: 'Attach page screenshot to chat' })).toBeDisabled();
  });
});
