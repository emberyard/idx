import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { TILES } from '../src/config-tiles.js';
import { addTile, densityOf, displaySlot, EMPTY_TILES, focusTile, glanceLine, initialTiles, moveTile, paintsStream, parseTiles, planGrid, reconcileTiles, removeTile, setDensity, stepFocus, tailLines } from '../src/tiles.js';

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

describe('tile layout (IDX-519)', () => {
  it('is finished: the Labs switch is retired and the numbers live in config', () => {
    const f = LABS.features.find((x) => x.id === TILES.labId);
    expect(f?.retired).toBe(true);
    expect(f?.ships).toBe('off');
    expect(f?.name).toBe('Several projects in one window');
    expect(TILES.max).toBe(6);
    expect(TILES.minTileWidth).toBe(420);
    expect(TILES.compactLines).toBeGreaterThan(0);
  });

  it('initialTiles caps at six and focuses the active project', () => {
    const l = initialTiles(ids, 'c');
    expect(l.projects).toEqual(ids.slice(0, 6));
    expect(l.focus).toBe('c');
    expect(initialTiles(ids, 'g').focus).toBe('a');
    expect(initialTiles([], null)).toEqual(EMPTY_TILES);
  });

  it('reconcile drops closed projects, repeats and the overflow, and moves focus off a gone tile', () => {
    const l = { projects: ['a', 'b', 'x', 'b', 'c'], density: { a: 'full' as const, x: 'glance' as const }, focus: 'x' };
    const r = reconcileTiles(l, ['a', 'b', 'c']);
    expect(r.projects).toEqual(['a', 'b', 'c']);
    expect(r.density).toEqual({ a: 'full' });
    expect(r.focus).toBe('a');
    expect(reconcileTiles(r, ['a', 'b', 'c'])).toBe(r);
    expect(reconcileTiles({ projects: ids, density: {}, focus: 'a' }, ids).projects).toHaveLength(TILES.max);
  });

  it('add refuses at the cap and for a repeat; remove hands focus to a neighbour', () => {
    let l = initialTiles(ids.slice(0, 5), 'a');
    l = addTile(l, 'f');
    expect(l.projects).toHaveLength(6);
    expect(l.focus).toBe('f');
    expect(addTile(l, 'g')).toBe(l);
    expect(addTile(l, 'a')).toBe(l);
    const r = removeTile(l, 'f');
    expect(r.focus).toBe('e');
    expect(removeTile(r, 'zz')).toBe(r);
    expect(removeTile(initialTiles(['a'], 'a'), 'a')).toEqual(EMPTY_TILES);
  });

  it('density is per project, defaults to Compact, and ignores unknown values and projects', () => {
    let l = initialTiles(['a', 'b'], 'a');
    expect(densityOf(l, 'a')).toBe('compact');
    l = setDensity(l, 'a', 'full');
    expect(densityOf(l, 'a')).toBe('full');
    expect(densityOf(l, 'b')).toBe('compact');
    expect(setDensity(l, 'zz', 'glance')).toBe(l);
    expect(setDensity(l, 'a', 'huge' as never)).toBe(l);
    expect(removeTile(l, 'a').density).toEqual({});
  });

  it('moveTile reorders, clamps, keeps focus on the same project', () => {
    const l = initialTiles(['a', 'b', 'c'], 'b');
    expect(moveTile(l, 'a', 2).projects).toEqual(['b', 'c', 'a']);
    expect(moveTile(l, 'c', -5).projects).toEqual(['c', 'a', 'b']);
    expect(moveTile(l, 'b', 1)).toBe(l);
    expect(moveTile(l, 'a', 2).focus).toBe('b');
  });

  it('focus is one tile; stepping wraps', () => {
    const l = initialTiles(['a', 'b', 'c'], 'c');
    expect(stepFocus(l, 1).focus).toBe('a');
    expect(stepFocus(l, -1).focus).toBe('b');
    expect(focusTile(l, 'zz')).toBe(l);
    expect(stepFocus(EMPTY_TILES, 1)).toBe(EMPTY_TILES);
  });

  it('planGrid: three tiles are 3 columns at 1440 and 3840; six are 3x2; narrow boards lose columns first', () => {
    expect(planGrid(1440, 900, 3)).toMatchObject({ cols: 3, rows: 1, tileWidth: 480 });
    expect(planGrid(3840, 2160, 3)).toMatchObject({ cols: 3, rows: 1, tileWidth: 1280 });
    expect(planGrid(3840, 2160, 6)).toMatchObject({ cols: 3, rows: 2, tileHeight: 1080 });
    expect(planGrid(3840, 2160, 4)).toMatchObject({ cols: 2, rows: 2 });
    expect(planGrid(1000, 800, 3)).toMatchObject({ cols: 2, rows: 2 });
    expect(planGrid(500, 800, 6)).toMatchObject({ cols: 1, rows: 6, tileHeight: TILES.minTileHeight });
    expect(planGrid(1440, 900, 0).cols).toBe(1);
  });

  it('parseTiles reads garbage as nothing and keeps only valid densities', () => {
    expect(parseTiles(null)).toBeNull();
    expect(parseTiles({ projects: [1] })).toBeNull();
    expect(parseTiles({ projects: ['a'], density: { a: 'full', b: 'nope' }, focus: 3 })).toEqual({ projects: ['a'], density: { a: 'full' }, focus: null });
  });

  it('two screens of the same size get different slots; Glance and an unfocused Full tile do not paint a stream', () => {
    const a = displaySlot({ id: '1', width: 3840, height: 2160 });
    const b = displaySlot({ id: '2', width: 3840, height: 2160 });
    expect(a).not.toBe(b);
    expect(a).toBe(displaySlot({ id: '1', width: 3840.4, height: 2160 }));
    expect(paintsStream('glance', true)).toBe(false);
    expect(paintsStream('compact', false)).toBe(true);
    expect(paintsStream('full', false)).toBe(false);
    expect(paintsStream('full', true)).toBe(true);
    expect(tailLines('one\n\ntwo\nthree\nfour', 2)).toEqual(['three', 'four']);
    expect(glanceLine('  hello   there  ', 80)).toBe('hello there');
    expect(glanceLine('abcdef', 4)).toBe('abc…');
  });
});
