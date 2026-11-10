import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME, PROJECTS_PAGE } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { getPreloadMock as pm } from '../test/preloadMock';
import { usePrefs } from '../theme/prefs';

// ticket 879: these tests drive the tab strip (on by default again, ticket 964) and set it explicitly.
beforeEach(() => usePrefs.setState({ showProjectTabs: true, projectTabsChosen: true }));

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { App } = await import('./App');

describe('window opens while the host boots (IDX-30)', () => {
  it('shows the Starting state without connecting, then connects on the first onHost and hydrates', async () => {
    mockMatchMedia(() => true);
    let wake: ((h: { port: number; token: string }) => void) | undefined;
    Object.assign(pm(), { hostReady: false, hostPort: 0, hostToken: '' });
    vi.mocked(pm().onHost).mockImplementation((cb) => { wake = cb; return () => { wake = undefined; }; });
    const host = createFakeHost({ 'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo' })],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} } as never] });
    const connect = vi.fn(() => host);
    render(<App connect={connect} />);
    const starting = screen.getByRole('status', { name: `Starting ${PRODUCT_NAME}` });
    expect(starting).toHaveTextContent(`Starting ${PRODUCT_NAME}…`);
    expect(starting.querySelector('.app-drag')).not.toBeNull();
    expect(connect).not.toHaveBeenCalled();
    act(() => wake?.({ port: 4100, token: 'tok' }));
    expect(connect).toHaveBeenCalledWith({ port: 4100, token: 'tok' });
    expect(await screen.findByTestId('topbar-project')).toBeInTheDocument(); // ticket 1160: one open project is the breadcrumb
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('a window whose host is already up connects at once with the bootstrap endpoint', () => {
    Object.assign(pm(), { hostReady: true, hostPort: 4100, hostToken: 't' });
    const connect = vi.fn(() => createFakeHost());
    render(<App connect={connect} />);
    expect(connect).toHaveBeenCalledWith({ port: 4100, token: 't' });
  });
});

describe('keys pressed while Starting… are queued, not dropped', () => {
  it('⌘⇧H during Starting goes to Projects once the window has hydrated', async () => {
    const { createIdxStore } = await import('../store/store');
    mockMatchMedia(() => true);
    let wake: ((h: { port: number; token: string }) => void) | undefined;
    Object.assign(pm(), { hostReady: false, hostPort: 0, hostToken: '' });
    vi.mocked(pm().onHost).mockImplementation((cb) => { wake = cb; return () => { wake = undefined; }; });
    const host = createFakeHost({ 'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo' })],
      'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} } as never] });
    const store = createIdxStore('w1');
    render(<App connect={() => host} store={store} />);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', metaKey: true, shiftKey: true, bubbles: true })); });
    act(() => wake?.({ port: 4100, token: 'tok' }));
    expect(await screen.findByRole('heading', { name: PROJECTS_PAGE.title })).toBeInTheDocument();
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().windowProjectIds).toEqual(['p1']); // the project stays open (ticket 1160: with Projects in front there is no breadcrumb)
  });
});
