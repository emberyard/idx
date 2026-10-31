import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { TILES } from '@idx/protocol/config-tiles';
import { installResizeObserver } from '../test/resizeObserver';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { loadTiles, tileActions, useTilesStore } from '../store/tiles';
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

beforeEach(() => { localStorage.clear(); useTilesStore.setState({ windowId: null, layout: EMPTY_TILES, loaded: false }); installResizeObserver(); });

describe('TilesView (IDX-519)', () => {
  it('lays three projects out as three tiles in one row and focuses the active project', () => {
    renderWithIdx(<TilesView />, { state: state() });
    const board = document.querySelector('[data-tiles-board]')!;
    expect(board.getAttribute('data-count')).toBe('3');
    expect(board.getAttribute('data-cols')).toBe('3');
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(document.querySelector('[data-tile="p1"]')).toHaveAttribute('data-focused', 'true');
    expect(document.querySelectorAll('[data-focused]')).toHaveLength(1);
  });

  it('density: Glance names one chat, Compact lists them, Full on an unfocused tile invites a click', () => {
    renderWithIdx(<TilesView />, { state: state() });
    const tile = document.querySelector<HTMLElement>('[data-tile="p2"]')!;
    expect(within(tile).getAllByRole('button', { name: /Fix the parser|Second chat/ })).toHaveLength(2);
    act(() => tileActions.density('p2', 'glance'));
    expect(within(tile).getAllByText(/Fix the parser|Second chat/)).toHaveLength(1);
    act(() => tileActions.density('p2', 'full'));
    expect(within(tile).getByText(TILES.copy.fullNotFocused)).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: TILES.copy.add })).toBeInTheDocument();
  });

  it('seven open projects tile only six', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
    renderWithIdx(<TilesView />, { state: state({ windowProjectIds: ids, projects: Object.fromEntries(ids.map((i) => [i, mk(i, `n-${i}`)])) }) });
    expect(screen.getAllByRole('article')).toHaveLength(6);
    expect(screen.getByText(TILES.copy.full(6))).toBeInTheDocument();
  });
});
