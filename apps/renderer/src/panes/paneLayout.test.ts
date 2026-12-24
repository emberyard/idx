import { describe, expect, it } from 'vitest';
import {
  activate, allPanes, closePane, drawnShares, effectiveZone, EMPTY_LAYOUT, fitLayout, findPane, isShown, limitsFor, MIN_SHARE, movePane, openPane, type PaneLayout,
  parseLayout, resizeColumns, resizeStacks,
} from './paneLayout';

const big = { cols: 3, rows: 2 };
const one = { cols: 1, rows: 1 };
const shape = (l: PaneLayout): string[][][] => l.columns.map((c) => c.stacks.map((s) => s.tabs));
const sums = (l: PaneLayout): number[] => [l.columns.reduce((n, c) => n + c.size, 0), ...l.columns.map((c) => c.stacks.reduce((n, s) => n + s.size, 0))];
const build = (...kinds: Parameters<typeof openPane>[1][]): PaneLayout => kinds.reduce((l, k) => openPane(l, k, big), EMPTY_LAYOUT);

describe('openPane', () => {
  it('fills columns first, Details at the left, then rows, then tabs', () => {
    let l = openPane(EMPTY_LAYOUT, 'diff', big);
    l = openPane(l, 'terminal', big);
    l = openPane(l, 'info', big);
    expect(shape(l)).toEqual([[['info']], [['diff']], [['terminal']]]);
    l = openPane(l, 'files', big);
    l = openPane(l, 'browser', big);
    l = openPane(l, 'reports', big);
    expect(shape(l)).toEqual([[['info']], [['diff'], ['browser']], [['terminal'], ['files', 'reports']]]);
    l = openPane(l, 'details', big);
    expect(allPanes(l)).toHaveLength(7);
    expect(isShown(l, 'details')).toBe(true);
    for (const s of sums(l)) expect(s).toBeCloseTo(1, 6);
  });
  it('one already open comes to the front, nothing moves', () => {
    const l = openPane(openPane(openPane(EMPTY_LAYOUT, 'diff', one), 'files', one), 'diff', one);
    expect(shape(l)).toEqual([[['diff', 'files']]]);
    expect(isShown(l, 'diff')).toBe(true);
  });
  it('with no room it joins the stack the person last used', () => {
    const lim = { cols: 2, rows: 1 };
    let l = openPane(openPane(EMPTY_LAYOUT, 'diff', lim), 'files', lim);
    l = openPane(l, 'terminal', lim, 'diff');
    expect(shape(l)).toEqual([[['diff', 'terminal']], [['files']]]);
  });
});

describe('closePane', () => {
  it('the neighbour tab comes to the front; empty stacks and columns go and the rest share the room', () => {
    let l = build('diff', 'files', 'terminal');
    l = movePane(l, 'files', l.columns[0]!.stacks[0]!.id, 'center', big);
    expect(shape(l)).toEqual([[['diff', 'files']], [['terminal']]]);
    l = closePane(l, 'files');
    expect(isShown(l, 'diff')).toBe(true);
    l = closePane(l, 'terminal');
    expect(shape(l)).toEqual([[['diff']]]);
    expect(l.columns[0]!.size).toBe(1);
    expect(closePane(l, 'diff')).toEqual(EMPTY_LAYOUT);
  });
});

describe('movePane', () => {
  it('center makes a tab, top/bottom make rows, left/right make columns', () => {
    let l = build('diff', 'files');
    const diffStack = l.columns[0]!.stacks[0]!.id;
    l = movePane(l, 'files', diffStack, 'bottom', big);
    expect(shape(l)).toEqual([[['diff'], ['files']]]);
    l = movePane(l, 'files', diffStack, 'right', big);
    expect(shape(l)).toEqual([[['diff']], [['files']]]);
    l = movePane(l, 'files', diffStack, 'top', big);
    expect(shape(l)).toEqual([[['files'], ['diff']]]);
    l = movePane(l, 'diff', l.columns[0]!.stacks[0]!.id, 'center', big);
    expect(shape(l)).toEqual([[['files', 'diff']]]);
    expect(isShown(l, 'diff')).toBe(true);
    for (const s of sums(l)) expect(s).toBeCloseTo(1, 6);
  });
  it('a lone pane dropped on itself changes nothing; past the limits an edge drop becomes a tab', () => {
    const l = build('diff', 'files');
    expect(movePane(l, 'diff', l.columns[0]!.stacks[0]!.id, 'left', big)).toBe(l);
    const tight = movePane(l, 'files', l.columns[0]!.stacks[0]!.id, 'bottom', { cols: 2, rows: 1 });
    expect(shape(tight)).toEqual([[['diff', 'files']]]);
  });
  it('an unknown target leaves the layout as it was', () => {
    const l = build('diff', 'files');
    expect(movePane(l, 'files', 'nope', 'center', big)).toBe(l);
  });
});

describe('resize', () => {
  it('moves the divider and keeps both sides at least MIN_SHARE', () => {
    let l = build('diff', 'files');
    l = resizeColumns(l, 0, 0.2);
    expect(l.columns[0]!.size).toBeCloseTo(0.7);
    l = resizeColumns(l, 0, 0.9);
    expect(l.columns[1]!.size).toBeCloseTo(MIN_SHARE);
    l = movePane(l, 'files', l.columns[0]!.stacks[0]!.id, 'bottom', big);
    l = resizeStacks(l, 0, 0, -0.9);
    expect(l.columns[0]!.stacks[0]!.size).toBeCloseTo(MIN_SHARE);
    expect(resizeColumns(l, 5, 0.1)).toBe(l);
  });
});

describe('fitLayout', () => {
  it('folds columns into rows and rows into tabs, keeping fronts, and gives the saved layout back when wider', () => {
    let saved = build('info', 'diff', 'files', 'terminal');
    saved = activate(saved, 'diff');
    const narrow = fitLayout(saved, { cols: 1, rows: 2 });
    expect(shape(narrow)).toEqual([[['info'], ['diff', 'files', 'terminal']]]);
    expect(isShown(narrow, 'info') && isShown(narrow, 'diff')).toBe(true);
    expect(shape(fitLayout(saved, { cols: 1, rows: 1 }))).toEqual([[['info', 'diff', 'files', 'terminal']]]);
    expect(fitLayout(saved, big)).toEqual(saved);
    for (const s of sums(narrow)) expect(s).toBeCloseTo(1, 6);
  });
});

describe('limitsFor (width breakpoints)', () => {
  const o = { colMin: 400, rowMin: 360, maxCols: 3, maxRows: 2 };
  it('2560 window: room for three columns and two rows beside the thread', () => expect(limitsFor(1536, 1396, o)).toEqual({ cols: 3, rows: 2 }));
  it('1920 window: two columns', () => expect(limitsFor(960, 1156, o)).toEqual({ cols: 2, rows: 2 }));
  it('1440 window: one column', () => expect(limitsFor(540, 856, o)).toEqual({ cols: 1, rows: 2 }));
  it('minimum window: one pane at a time', () => expect(limitsFor(320, 300, o)).toEqual({ cols: 1, rows: 1 }));
});

describe('persist and restore', () => {
  it('a saved layout round-trips through JSON', () => {
    const l = build('info', 'files', 'terminal');
    expect(parseLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
  });
  it('untrusted input: unknown panes, duplicates, bad sizes and junk are dropped', () => {
    const l = parseLayout({ columns: [{ id: 'c', size: -3, stacks: [{ id: 's', tabs: ['diff', 'nope', 'diff'], active: 'nope', size: 'x' }] }, 7, { stacks: [{ tabs: ['diff'] }] }, { stacks: [] }] });
    expect(shape(l)).toEqual([[['files']]]);
    expect(l.columns[0]!.stacks[0]!.active).toBe('files');
    expect(parseLayout(null)).toEqual(EMPTY_LAYOUT);
    expect(parseLayout({ columns: 'x' })).toEqual(EMPTY_LAYOUT);
  });
  it('findPane says where a pane is', () => {
    const l = build('diff', 'files');
    expect(findPane(l, 'files')).toEqual({ col: 1, stack: 0 });
    expect(findPane(l, 'browser')).toBeNull();
  });
});

describe('effectiveZone and the pane minimum', () => {
  it('an edge past the limits previews as a tab, the same as the drop does', () => {
    const l = build('diff', 'files');
    const target = l.columns[0]!.stacks[0]!.id;
    expect(effectiveZone(l, 'files', target, 'bottom', { cols: 2, rows: 1 })).toBe('center');
    expect(effectiveZone(l, 'files', target, 'bottom', big)).toBe('bottom');
    expect(effectiveZone(l, 'files', target, 'right', { cols: 1, rows: 2 })).toBe('center');
  });
  it('a divider stops at the given minimum share', () => {
    const l = resizeColumns(build('diff', 'files'), 0, 0.4, 0.3);
    expect(l.columns[1]!.size).toBeCloseTo(0.3);
  });
});

describe('drawnShares: never under the readable width when drawn', () => {
  it('lifts a narrow column to the minimum and keeps the others in proportion', () => {
    const d = drawnShares([0.25, 0.75], 880, 360);
    expect(d[0]! * 880).toBeCloseTo(360, 0);
    expect(d[0]! + d[1]!).toBeCloseTo(1, 6);
  });
  it('leaves shares that are already wide enough alone, and never asks more than an equal split', () => {
    expect(drawnShares([0.5, 0.5], 2000, 360)).toEqual([0.5, 0.5]);
    const tight = drawnShares([0.1, 0.1, 0.8], 600, 360);
    for (const x of tight) expect(x).toBeCloseTo(1 / 3, 6);
  });
});
