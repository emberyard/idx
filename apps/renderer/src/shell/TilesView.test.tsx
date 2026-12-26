import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { TILES } from '@idx/protocol/config-tiles';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { TILE_DRAG_MIME as TILE_DRAG, loadTiles, setTileDisplay, tileActions, useTilesStore } from '../store/tiles';
import { EMPTY_TILES } from '@idx/protocol/tiles';
import { TilesView } from './TilesView';

const mk = (id: string, name: string) => makeProject({ id, name, quick: false });
const state = (extra: object = {}) => ({
  windowId: 'w1', view: 'tiles' as const,
  windowProjectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p1',
  projects: { p1: mk('p1', 'alpha'), p2: mk('p2', 'beta'), p3: mk('p3', 'gamma') },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p2', title: 'Fix the parser', status: 'working' as const }),
    b: makeSession({ id: 'b', projectId: 'p2', title: 'Second chat', status: 'done' as const }),
  },
  ...extra,
});

beforeEach(() => { localStorage.clear(); useTilesStore.setState({ windowId: null, display: null, layout: EMPTY_TILES, loaded: false }); installResizeObserver(); });

describe('TilesView (IDX-519)', () => {
  it('ticket 1805: one density switch above the tiles; a tile carries no density control of its own', () => {
    renderWithIdx(<TilesView />, { state: state() });
    expect(screen.getAllByRole('radiogroup', { name: TILES.copy.densityAll })).toHaveLength(1);
    expect(document.querySelectorAll('[data-tile] [role="radiogroup"]')).toHaveLength(0);
    for (const id of ['p1', 'p2', 'p3']) expect(within(document.querySelector(`[data-tile="${id}"]`) as HTMLElement).getAllByRole('button').length).toBeLessThanOrEqual(2);
    act(() => screen.getByRole('radio', { name: new RegExp(TILES.copy.density.glance) }).click());
    for (const id of ['p1', 'p2', 'p3']) expect(document.querySelector(`[data-tile="${id}"]`)).toHaveAttribute('data-density', 'glance');
  });

  it('IDX-790 D38: a project that is open but not on the board is named, not only a plus', () => {
    renderWithIdx(<TilesView />, { state: state() });
    act(() => tileActions.remove('p3'));
    expect(screen.getByTestId('tiles-more')).toHaveTextContent(TILES.copy.moreOffBoard(1));
    expect(document.querySelector('[data-tile="p3"]')).toBeNull();
  });

  it('lays three projects out as three tiles in one row and focuses the active project', () => {
    renderWithIdx(<TilesView />, { state: state() });
    const board = document.querySelector('[data-tiles-board]')!;
    expect(board.getAttribute('data-count')).toBe('3');
    expect(board.getAttribute('data-cols')).toBe('3');
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(document.querySelector('[data-tile="p1"]')).toHaveAttribute('data-focused', 'true');
    expect(document.querySelectorAll('[data-focused]')).toHaveLength(1);
  });

  it('ticket 814: Compact stays a short track (capped, not one line) and Full fills the board', () => {
    const preview = Array.from({ length: 20 }, (_, i) => `row ${i + 1}`).join('\n');
    renderWithIdx(<TilesView />, { state: state({
      sessions: { a: makeSession({ id: 'a', projectId: 'p2', title: 'Long', status: 'working' as const, preview }) },
      activeSessionByProject: { p2: 'a' },
    }) });
    const rows = document.querySelector('[data-tile-rows]')!;
    expect(rows).toHaveAttribute('data-tile-rows', 'short');
    expect(Number(rows.getAttribute('data-short-track'))).toBeGreaterThanOrEqual(TILES.minTileHeight);
    expect(Number(rows.getAttribute('data-short-track'))).toBeLessThanOrEqual(TILES.shortMaxHeight);
    const tile = document.querySelector<HTMLElement>('[data-tile="p2"]')!;
    expect(within(tile).getByText('row 20')).toBeInTheDocument();
    act(() => tileActions.density('p1', 'full'));
    expect(document.querySelector('[data-tile-rows]')).toHaveAttribute('data-tile-rows', 'fill');
    expect(document.querySelector('[data-tile="p2"]')?.className).toContain('self-start');
  });

  it('ticket 814: the columns follow the measured board width (two columns when three do not fit), from the first paint', () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<TilesView />, { state: state() });
      ro.resizeAll(TILES.minTileWidth * 3 - 1);
      expect(document.querySelector('[data-tiles-board]')).toHaveAttribute('data-cols', '2');
      ro.resizeAll(TILES.minTileWidth * 3 + 100);
      expect(document.querySelector('[data-tiles-board]')).toHaveAttribute('data-cols', '3');
    } finally { ro.restore(); }
  });

  it('Glance is a status dot and one line, Compact is the last lines read-only, Full pauses until focused', () => {
    renderWithIdx(<TilesView />, { state: state({
      sessions: {
        a: makeSession({ id: 'a', projectId: 'p2', title: 'Fix the parser', status: 'working' as const, preview: 'line one\nline two\nline three' }),
        b: makeSession({ id: 'b', projectId: 'p2', title: 'Second chat', status: 'done' as const }),
      },
      activeSessionByProject: { p2: 'a' },
    }) });
    const tile = document.querySelector<HTMLElement>('[data-tile="p2"]')!;
    expect(tile).toHaveAttribute('data-stream', 'readonly');
    expect(tile.querySelector('[data-compact-lines]')).toHaveAttribute('aria-readonly', 'true');
    expect(within(tile).getByText('line three')).toBeInTheDocument();
    expect(tile.querySelector('textarea, [contenteditable=true]')).toBeNull();
    act(() => tileActions.density('p2', 'glance'));
    expect(tile).toHaveAttribute('data-stream', 'off');
    expect(tile.querySelector('[data-status-dot="working"]')).toBeTruthy();
    expect(tile.querySelector('[data-glance-line]')?.textContent).toContain('line one');
    act(() => tileActions.density('p2', 'full'));
    expect(tile).toHaveAttribute('data-stream', 'paused');
    expect(within(tile).getByText(TILES.copy.fullNotFocused)).toBeInTheDocument();
    expect(document.querySelector('[data-tile="p1"]')).toHaveAttribute('data-stream', 'readonly');
  });

  it('Glance and Compact use the loaded chat when the preview is empty, and a titled chat is not "no chats"', () => {
    renderWithIdx(<TilesView />, { state: state({
      sessions: { a: makeSession({ id: 'a', projectId: 'p2', title: 'Rating notes', preview: '' }) },
      activeSessionByProject: { p2: 'a' },
      messages: { a: [{ id: 'm1', sessionId: 'a', role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'scored the clip' }], ts: 2 }] },
    }) });
    act(() => tileActions.density('p2', 'glance'));
    const tile = document.querySelector<HTMLElement>('[data-tile="p2"]')!;
    expect(tile.querySelector('[data-glance-line]')?.textContent).toContain('scored the clip');
    act(() => tileActions.density('p2', 'compact'));
    expect(within(tile).getByText('scored the clip')).toBeInTheDocument();
    act(() => tileActions.density('p3', 'compact'));
    const empty = document.querySelector('[data-tile="p3"]')!;
    expect(empty.textContent).toContain(TILES.copy.noChats);
    act(() => tileActions.density('p2', 'full'));
    expect(tile).toHaveAttribute('data-stream', 'paused');
    expect(within(tile).getByText('scored the clip')).toBeInTheDocument();
  });

  it('remembers the arrangement per display and the density per project', () => {
    setTileDisplay({ id: '1', width: 3840, height: 2160 });
    renderWithIdx(<TilesView />, { state: state() });
    fireEvent.keyDown(document.querySelector('[data-tile="p1"] [data-tile-header]')!, { key: 'ArrowRight', altKey: true });
    act(() => tileActions.density('p2', 'glance'));
    act(() => setTileDisplay({ id: '2', width: 3840, height: 2160 }));
    expect(useTilesStore.getState().layout.projects).toEqual(['p1', 'p2', 'p3']);
    expect(document.querySelector('[data-tile="p2"]')).toHaveAttribute('data-density', 'glance');
    act(() => setTileDisplay({ id: '1', width: 3840, height: 2160 }));
    expect(useTilesStore.getState().layout.projects).toEqual(['p2', 'p1', 'p3']);
    expect(document.querySelector('[data-tile="p2"]')).toHaveAttribute('data-density', 'glance');
  });

  it('alt+arrow on a tile header reorders and the layout is saved for this window', () => {
    renderWithIdx(<TilesView />, { state: state() });
    fireEvent.keyDown(document.querySelector('[data-tile="p1"] [data-tile-header]')!, { key: 'ArrowRight', altKey: true });
    expect(useTilesStore.getState().layout.projects).toEqual(['p2', 'p1', 'p3']);
    expect(loadTiles('w1')?.projects).toEqual(['p2', 'p1', 'p3']);
  });

  it('a saved layout comes back, minus a project that is no longer open', () => {
    localStorage.setItem(`${TILES.storagePrefix}w1`, JSON.stringify({ projects: ['p3', 'gone', 'p1'], density: { p3: 'glance' }, focus: 'p3' }));
    renderWithIdx(<TilesView />, { state: state() });
    expect(useTilesStore.getState().layout).toMatchObject({ projects: ['p3', 'p1'], focus: 'p3', density: { p3: 'glance' } });
    expect(document.querySelector('[data-tile="p3"]')).toHaveAttribute('data-density', 'glance');
  });

  it('pointing at a tile moves the one focus there', () => {
    renderWithIdx(<TilesView />, { state: state() });
    fireEvent.pointerDown(document.querySelector('[data-tile="p3"] [data-tile-header]')!);
    expect(useTilesStore.getState().layout.focus).toBe('p3');
    expect(document.querySelectorAll('[data-focused]')).toHaveLength(1);
  });

  it('taking a tile off keeps the project open and lets it be added back', () => {
    renderWithIdx(<TilesView />, { state: state() });
    fireEvent.click(screen.getByRole('button', { name: TILES.copy.remove('beta') }));
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('button', { name: TILES.copy.addProject })).toBeInTheDocument();
    expect(document.querySelector('[data-tile-rows]')).toHaveAttribute('data-tile-rows', 'short');
  });

  it('a drop swaps the two tiles, an edge snap widens, and Escape restores a maximised tile', () => {
    renderWithIdx(<TilesView />, { state: state() });
    const header = document.querySelector('[data-tile="p1"] [data-tile-header]')!;
    const target = document.querySelector('[data-tile="p3"]')!;
    const data = { setData: () => {}, getData: () => 'p1', types: [TILE_DRAG], effectAllowed: 'move', dropEffect: 'move' };
    fireEvent.dragStart(header, { dataTransfer: data });
    fireEvent.drop(target, { dataTransfer: data });
    const order = [...document.querySelectorAll('[data-tile]')].map((t) => t.getAttribute('data-tile'));
    expect(order).toEqual(['p3', 'p2', 'p1']);
    const edge = document.querySelector('[data-tile="p3"] [data-tile-resize="e"]')!;
    fireEvent.pointerDown(edge, { clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 800 });
    fireEvent.pointerUp(window);
    expect(document.querySelector('[data-tile="p3"]')).toHaveAttribute('data-span', '2x1');
    fireEvent.doubleClick(document.querySelector('[data-tile="p3"] [data-tile-header]')!);
    expect(document.querySelector('[data-tiles-board]')).toHaveAttribute('data-maximized', 'p3');
    expect(document.querySelectorAll('[data-tile]')).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('[data-tiles-board]')).not.toHaveAttribute('data-maximized');
    expect(document.querySelectorAll('[data-tile]')).toHaveLength(3);
    expect(document.querySelector('[data-tile="p3"]')).toHaveAttribute('data-span', '2x1');
  });

  it('seven open projects tile only six', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
    renderWithIdx(<TilesView />, { state: state({ windowProjectIds: ids, projects: Object.fromEntries(ids.map((i) => [i, mk(i, `n-${i}`)])) }) });
    expect(screen.getAllByRole('article')).toHaveLength(6);
    expect(screen.getByText(TILES.copy.full(6))).toBeInTheDocument();
  });
});
