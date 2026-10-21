import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWindowDrag } from '../lib/dropModel';
import { fakeDrop } from '../test/fakeDrop';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { WindowDrop } from './WindowDrop';

/**
 * IDX-390: one drop model for the whole window. The surfaces below stand in for the real ones (tab strip, top bar, Home,
 * chat column, message box, terminal): the window decides, so none of them needs its own folder handler.
 */
const host = () => createFakeHost({ 'project.create': ({ path }) => makeProject({ id: `id:${path}`, name: path.split('/').pop()!, path, kind: 'repo' }) });
function setup() {
  vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/Users/r/${f.name}`);
  const client = host();
  const utils = renderWithIdx(
    <>
      <WindowDrop />
      <div data-testid="tabstrip" /><div data-testid="topbar" /><div data-testid="home" />
      <div data-drop-owner="chat" data-testid="chat"><p data-testid="transcript" /></div>
      <form data-drop-owner="composer" data-testid="composer"><textarea aria-label="Message" /></form>
      <div data-drop-owner="terminal" data-testid="terminal" />
    </>, { client });
  return { ...utils, client };
}
const created = (client: ReturnType<typeof host>) => client.calls.filter((c) => c.method === 'project.create').map((c) => (c.params as { path: string }).path);
const titles = () => useToasts.getState().items.map((t) => t.title);
beforeEach(() => { useToasts.setState({ items: [] }); useWindowDrag.setState({ folderish: false }); });

describe('IDX-390: a Finder folder opens as a project from anywhere in the window', () => {
  for (const place of ['tabstrip', 'topbar', 'home', 'chat', 'transcript']) {
    it(`dropped on ${place}: project.create, the tab activates, calm "Opened" toast, the page is not navigated`, async () => {
      const { client, store } = setup();
      const ev = fireEvent.drop(screen.getByTestId(place), { dataTransfer: fakeDrop([{ name: 'site', dir: true }]) });
      expect(ev).toBe(false); // default prevented: the window never loads the folder
      await vi.waitFor(() => expect(created(client)).toEqual(['/Users/r/site']));
      await vi.waitFor(() => expect(store.getState().activeProjectId).toBe('id:/Users/r/site'));
      expect(titles()).toContain('Opened site');
    });
  }

  it('an already-open project just activates (the host returns the same project; no second one)', async () => {
    const { client, store } = setup();
    for (let i = 0; i < 2; i++) {
      fireEvent.drop(screen.getByTestId('home'), { dataTransfer: fakeDrop([{ name: 'site', dir: true }]) });
      await vi.waitFor(() => expect(created(client)).toHaveLength(i + 1));
    }
    await vi.waitFor(() => expect(Object.keys(store.getState().projects)).toEqual(['id:/Users/r/site']));
    await vi.waitFor(() => expect(store.getState().activeProjectId).toBe('id:/Users/r/site'));
  });

  it('several folders open the last one and say how many were added', async () => {
    const { client } = setup();
    fireEvent.drop(screen.getByTestId('topbar'), { dataTransfer: fakeDrop([{ name: 'a', dir: true }, { name: 'b', dir: true }]) });
    await vi.waitFor(() => expect(created(client)).toEqual(['/Users/r/a', '/Users/r/b']));
    expect(titles()).toContain('Added 2 projects');
  });

  it('a folder and a file dropped on the chat column: the folder opens, the file still attaches', async () => {
    const { client, store } = setup();
    fireEvent.drop(screen.getByTestId('transcript'), { dataTransfer: fakeDrop([{ name: 'site', dir: true }, { name: 'a.png', type: 'image/png' }]) });
    await vi.waitFor(() => expect(created(client)).toEqual(['/Users/r/site']));
    expect(store.getState().composerAttach?.paths).toEqual(['/Users/r/a.png']);
  });
});

describe('IDX-390: files outside the message box', () => {
  it('a file on the tab strip, top bar or Home gets the calm hint and nothing is created', () => {
    const { client } = setup();
    for (const place of ['tabstrip', 'topbar', 'home']) fireEvent.drop(screen.getByTestId(place), { dataTransfer: fakeDrop([{ name: 'a.png', type: 'image/png' }]) });
    expect(titles()).toEqual(['Drop onto the message box to attach', 'Drop onto the message box to attach', 'Drop onto the message box to attach']);
    expect(created(client)).toEqual([]);
  });
  it('the chat column keeps attaching plain files itself: no hint from the window', () => {
    setup();
    fireEvent.drop(screen.getByTestId('chat'), { dataTransfer: fakeDrop([{ name: 'a.png', type: 'image/png' }]) });
    expect(titles()).toEqual([]);
  });
  it('the message box and a terminal keep their drops (the window steps aside)', () => {
    const { client } = setup();
    for (const place of ['composer', 'terminal']) {
      const ev = fireEvent.drop(screen.getByTestId(place), { dataTransfer: fakeDrop([{ name: 'site', dir: true }]) });
      expect(ev).toBe(false); // still never navigates
    }
    expect(created(client)).toEqual([]);
    expect(titles()).toEqual([]);
  });
});

describe('IDX-390: one highlight, and a missed drop never replaces the page', () => {
  it('a drag that may be a folder shows the one window highlight; a typed file does not; leaving the window clears it', () => {
    setup();
    fireEvent.dragEnter(screen.getByTestId('tabstrip'), { dataTransfer: fakeDrop([{ name: 'site' }]) });
    expect(screen.getByTestId('window-drop-zone')).toHaveTextContent('Drop a folder to open it as a project');
    expect(document.documentElement).toHaveAttribute('data-file-drag');
    fireEvent.dragLeave(screen.getByTestId('tabstrip'), { dataTransfer: fakeDrop([{ name: 'site' }]), relatedTarget: null });
    expect(screen.queryByTestId('window-drop-zone')).toBeNull();
    expect(document.documentElement).not.toHaveAttribute('data-file-drag');
    fireEvent.dragEnter(screen.getByTestId('home'), { dataTransfer: fakeDrop([{ name: 'a.png', type: 'image/png' }]) });
    expect(screen.queryByTestId('window-drop-zone')).toBeNull();
  });
  it('no highlight over the message box or a terminal (they show their own)', () => {
    setup();
    fireEvent.dragOver(screen.getByTestId('composer'), { dataTransfer: fakeDrop([{ name: 'site' }]) });
    expect(screen.queryByTestId('window-drop-zone')).toBeNull();
  });
  it('a drag that stops sending events (the pointer crossed a native region) clears itself', () => {
    vi.useFakeTimers();
    try {
      setup();
      fireEvent.dragOver(screen.getByTestId('home'), { dataTransfer: fakeDrop([{ name: 'site' }]) });
      expect(screen.getByTestId('window-drop-zone')).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(600); });
      expect(screen.queryByTestId('window-drop-zone')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('every file dragover anywhere is accepted (preventDefault), so the drop comes to the app and not the browser', () => {
    setup();
    expect(fireEvent.dragOver(screen.getByTestId('home'), { dataTransfer: fakeDrop([{ name: 'x' }]) })).toBe(false);
    expect(fireEvent.dragOver(screen.getByTestId('home'), { dataTransfer: { types: ['text/plain'] } })).toBe(true); // not ours
  });
});
