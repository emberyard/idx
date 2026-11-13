import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOTATE } from '@idx/protocol/config';
import type { Annotation, LabRow } from '@idx/protocol/schemas';
import type { AnnotatePick, BrowserState, BrowserTab } from '../host/preload';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { BrowserView } from './BrowserView';

const C = ANNOTATE.copy;
const tab = (over: Partial<BrowserTab> = {}): BrowserTab => ({
  id: 't1', url: 'http://localhost:3000/shop#top', title: 'Shop', active: true, isLoading: false, canGoBack: false, canGoForward: false,
  favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: null, ...over,
});
const state = (tabs: BrowserTab[]): BrowserState => ({ tabs, canGoBack: false, canGoForward: false, loading: false, recent: [] });
const labRow = (s: LabRow['state']): LabRow => ({ id: ANNOTATE.labId, name: 'Annotate', what: 'w', writes: 'Only the database.', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state: s, projects: [], cap: null });
const setLab = (s: LabRow['state']) => useLabsStore.setState({ snapshot: { features: [labRow(s)] }, load: 'ready' });

const PICK: AnnotatePick = {
  view: { x: 40, y: 50, w: 100, h: 30 },
  target: {
    kind: 'element', selector: 'main > button.buy', tag: 'button', html: '<button class="buy">Buy now</button>', text: 'Buy now', selection: '',
    styles: { color: 'rgb(0, 0, 0)', 'font-size': '14px' }, rect: { x: 40, y: 450, w: 100, h: 30 }, viewport: { w: 1000, h: 700 },
  },
};
const saved = (over: Partial<Annotation> = {}): Annotation => ({
  id: 'a1', projectId: 'p1', pageKey: 'http://localhost:3000/shop', url: 'http://localhost:3000/shop', title: 'Shop', kind: 'comment', note: 'Make this bigger',
  target: PICK.target, status: 'open', createdAt: 1, resolvedAt: null, ...over,
});

let push: (s: BrowserState) => void = () => {};
let pending: AnnotatePick | null = null;
beforeEach(() => {
  push = () => {};
  pending = null;
  vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
  vi.mocked(pm().browser.annotate).mockImplementation(async (_id, op) => {
    if (op !== 'take') return { alive: true, pick: null };
    const pick = pending; pending = null;
    return { alive: true, pick };
  });
});
afterEach(() => { vi.restoreAllMocks(); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('Annotate in the Browser panel (ticket 516)', () => {
  it('is in the toolbar before Labs answers, and a stored Off leaves it there', async () => {
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    expect(await screen.findByRole('button', { name: C.action })).toBeEnabled();
    act(() => setLab('off'));
    expect(screen.getByRole('button', { name: C.action })).toBeEnabled();
    act(() => setLab('on'));
    expect(screen.getByRole('button', { name: C.action })).toBeEnabled();
  });

  it('needs a web or file page', () => {
    setLab('on');
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab({ url: 'about:blank' })])));
    expect(screen.getByRole('button', { name: C.action })).toBeDisabled();
  });

  it('Ask: a pick goes to the next message as text + a cropped screenshot, and nothing is sent', async () => {
    setLab('on');
    vi.mocked(pm().browser.annotateShot).mockResolvedValue('/data/screenshots/crop.png');
    const { store, client } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    expect(pm().browser.annotate).toHaveBeenCalledWith('t1', 'start');
    expect(screen.getByText(C.hint)).toBeInTheDocument();
    pending = PICK;
    expect(await screen.findByTestId('annotate-target')).toHaveTextContent('Selected <button>');
    await userEvent.type(screen.getByRole('textbox', { name: C.kindLabels.ask }), 'Why is this grey?{Enter}');
    await waitFor(() => expect(store.getState().composerInsert).not.toBeNull());
    const text = store.getState().composerInsert!.text;
    expect(text).toContain('**Question about the page**');
    expect(text).toContain('Note: Why is this grey?');
    expect(text).toContain('Address: http://localhost:3000/shop#top');
    expect(text).toContain('`main > button.buy`');
    expect(text).toContain('<button class="buy">Buy now</button>');
    expect(text).toContain('font-size: 14px');
    expect(text).toContain(ANNOTATE.text.screenshot);
    expect(store.getState().composerAttach?.paths).toEqual(['/data/screenshots/crop.png']);
    expect(pm().browser.annotateShot).toHaveBeenCalledWith('t1', { x: 40, y: 50, w: 100, h: 30, vw: 1000 });
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(client.calls.some((c) => c.method === 'annotate.add')).toBe(false); // Ask is not saved
    // The highlight is released so the person can pick again.
    expect(pm().browser.annotate).toHaveBeenCalledWith('t1', 'resume');
    expect(screen.queryByTestId('annotate-target')).toBeNull();
  });

  it('Request change uses its own heading; a failed screenshot still sends the text and says so', async () => {
    setLab('on');
    vi.mocked(pm().browser.annotateShot).mockResolvedValue(null);
    const { store } = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    pending = PICK;
    await screen.findByTestId('annotate-target');
    await userEvent.click(screen.getByRole('radio', { name: C.kindLabels.change }));
    await userEvent.type(screen.getByRole('textbox', { name: C.kindLabels.change }), 'Make it blue');
    await userEvent.click(screen.getByRole('button', { name: C.send }));
    await waitFor(() => expect(store.getState().composerInsert).not.toBeNull());
    expect(store.getState().composerInsert!.text).toContain('**Change requested on the page**');
    expect(store.getState().composerInsert!.text).not.toContain(ANNOTATE.text.screenshot);
    expect(store.getState().composerAttach).toBeNull();
    expect(useToasts.getState().items.map((t) => t.title)).toContain(C.shotFailed);
  });

  it('Comment: saved for this page address (no fragment), listed, resolved and deleted; nothing goes to the chat', async () => {
    setLab('on');
    let rows: Annotation[] = [];
    const client = createFakeHost({
      'annotate.list': () => rows,
      'annotate.add': (p) => { const r = saved({ note: p.note }); rows = [r]; return r; },
      'annotate.resolve': (p) => { rows = rows.map((r) => ({ ...r, status: p.resolved ? 'resolved' : 'open', resolvedAt: p.resolved ? 5 : null })); return rows[0]!; },
      'annotate.remove': () => { rows = []; return { ok: true }; },
    });
    const { store } = renderWithIdx(<BrowserView projectId="p1" />, { client });
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    pending = PICK;
    await screen.findByTestId('annotate-target');
    await userEvent.click(screen.getByRole('radio', { name: C.kindLabels.comment }));
    await userEvent.type(screen.getByRole('textbox', { name: C.kindLabels.comment }), 'Make this bigger');
    await userEvent.click(screen.getByRole('button', { name: C.save }));
    const add = await waitFor(() => { const c = client.calls.find((x) => x.method === 'annotate.add'); expect(c).toBeDefined(); return c!; });
    expect(add.params).toMatchObject({ projectId: 'p1', url: 'http://localhost:3000/shop#top', kind: 'comment', note: 'Make this bigger' });
    expect(client.calls.find((x) => x.method === 'annotate.list')?.params).toEqual({ projectId: 'p1', pageKey: 'http://localhost:3000/shop' });
    expect(store.getState().composerInsert).toBeNull();
    // The list opens with the new comment; the toolbar button counts it.
    const list = await screen.findByTestId('annotate-list');
    expect(list).toHaveTextContent('Make this bigger');
    expect(screen.getByTestId('annotate-count')).toHaveTextContent('1');
    await userEvent.click(screen.getByRole('button', { name: C.resolve }));
    await waitFor(() => expect(screen.queryByText('Make this bigger')).toBeNull()); // resolved ones fold away
    expect(screen.queryByTestId('annotate-count')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: C.showResolved }));
    expect(screen.getByText('Make this bigger').closest('li')).toHaveAttribute('data-status', 'resolved');
    await userEvent.click(screen.getByRole('button', { name: C.reopen }));
    await waitFor(() => expect(screen.getByTestId('annotate-count')).toHaveTextContent('1'));
    useToasts.setState({ items: [] });
    await userEvent.click(screen.getByRole('button', { name: C.sendAgain }));
    expect(store.getState().composerInsert?.text).toContain('**Comment on the page**');
    expect(store.getState().composerInsert?.text).toContain('Note: Make this bigger');
    expect(useToasts.getState().items.map((t) => t.title)).not.toContain(C.shotFailed);
    await userEvent.click(screen.getByRole('button', { name: C.remove }));
    await waitFor(() => expect(screen.queryByText('Make this bigger')).toBeNull());
  });

  it('Esc in the page cancels the pick first, then stops the mode; stopping removes the overlay; a new document starts it again', async () => {
    setLab('on');
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    pending = PICK;
    await screen.findByTestId('annotate-target');
    let esc = true;
    vi.mocked(pm().browser.annotate).mockImplementation(async (_id, op) => (op === 'take' && esc ? (esc = false, { alive: true, pick: null, esc: true }) : { alive: true, pick: null }));
    await waitFor(() => expect(screen.queryByTestId('annotate-target')).toBeNull());
    expect(screen.getByTestId('annotate-bar')).toBeInTheDocument(); // still annotating
    esc = true;
    // The bar leaves on the render that turns the mode off. `stop` runs in that effect's cleanup, which can commit a turn later, so both are waited together.
    await waitFor(() => {
      expect(screen.queryByTestId('annotate-bar')).toBeNull();
      expect(pm().browser.annotate).toHaveBeenCalledWith('t1', 'stop');
    });
    // A navigation replaces the page's script: the mode puts it back by itself.
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    vi.mocked(pm().browser.annotate).mockClear();
    let first = true;
    vi.mocked(pm().browser.annotate).mockImplementation(async (_id, op) => (op === 'take' && first ? (first = false, { alive: false, pick: null }) : { alive: true, pick: null }));
    await waitFor(() => expect(pm().browser.annotate).toHaveBeenCalledWith('t1', 'start'));
  });

  it('IDX-1196: sending a saved comment again does not say the screenshot failed', async () => {
    setLab('on');
    useToasts.setState({ items: [] });
    const client = createFakeHost({ 'annotate.list': () => [saved()] });
    const { store } = renderWithIdx(<BrowserView projectId="p1" />, { client });
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    await userEvent.click(await screen.findByRole('button', { name: C.listOpen(1) }));
    await userEvent.click(screen.getByRole('button', { name: C.sendAgain }));
    expect(store.getState().composerInsert?.text).toContain('**Comment on the page**');
    expect(useToasts.getState().items.map((t) => t.title)).not.toContain(C.shotFailed);
  });

  it('IDX-1196: a failed annotate poll is swallowed and the bar stays up', async () => {
    setLab('on');
    const reasons: unknown[] = [];
    const onRej = (reason: unknown) => { reasons.push(reason); };
    process.on('unhandledRejection', onRej);
    vi.mocked(pm().browser.annotate).mockImplementation(async (_id, op) => {
      if (op === 'take') throw new Error('poll broke');
      return { alive: true, pick: null };
    });
    try {
      renderWithIdx(<BrowserView projectId="p1" />);
      act(() => push(state([tab()])));
      await userEvent.click(screen.getByRole('button', { name: C.action }));
      await screen.findByTestId('annotate-bar');
      await new Promise((r) => setTimeout(r, ANNOTATE.limits.pollMs + 80));
      expect(screen.getByTestId('annotate-bar')).toBeInTheDocument();
      expect(reasons).toEqual([]);
    } finally { process.off('unhandledRejection', onRej); }
  });

  it('IDX-1196: a comment that finishes after the page changes does not open that page’s list', async () => {
    setLab('on');
    let release: (a: Annotation) => void = () => {};
    const client = createFakeHost({
      'annotate.list': () => [],
      'annotate.add': () => new Promise<Annotation>((res) => { release = res; }),
    });
    renderWithIdx(<BrowserView projectId="p1" />, { client });
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    pending = PICK;
    await screen.findByTestId('annotate-target');
    await userEvent.click(screen.getByRole('radio', { name: C.kindLabels.comment }));
    await userEvent.type(screen.getByRole('textbox', { name: C.kindLabels.comment }), 'Make this bigger');
    await userEvent.click(screen.getByRole('button', { name: C.save }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'annotate.add')).toBe(true));
    act(() => push(state([tab({ url: 'http://localhost:3000/other' })])));
    release(saved());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('annotate-list')).toBeNull();
  });

  it('a stored Off does not stop the mode', async () => {
    setLab('on');
    renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push(state([tab()])));
    await userEvent.click(screen.getByRole('button', { name: C.action }));
    expect(screen.getByTestId('annotate-bar')).toBeInTheDocument();
    act(() => setLab('off'));
    expect(screen.getByTestId('annotate-bar')).toBeInTheDocument();
    expect(pm().browser.annotate).not.toHaveBeenCalledWith('t1', 'stop');
  });
});
