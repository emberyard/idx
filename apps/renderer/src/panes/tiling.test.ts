import { describe, expect, it } from 'vitest';
import { PANES } from '#config';
import { parseLayout } from './paneLayout';
import { dragPair, groupKinds, planTiles, resolveWeights } from './tiling';

const shape = (kinds: Parameters<typeof planTiles>[0], width: number): string[][] | null => planTiles(kinds, width)?.rows.map((r) => [...r.cells]) ?? null;

describe('IDX-1259 tiling of groups', () => {
  it('1 group is the whole area; none is nothing', () => {
    expect(shape(['browser'], 900)).toEqual([['browser']]);
    expect(planTiles([], 900)).toBeNull();
  });
  it('2 groups: top and bottom while the area is under the stack width, side by side from it', () => {
    expect(shape(['browser', 'terminal'], PANES.stackBelow - 1)).toEqual([['browser'], ['terminal']]);
    expect(planTiles(['browser', 'terminal'], PANES.stackBelow - 1)?.id).toBe('2v');
    expect(shape(['browser', 'terminal'], PANES.stackBelow)).toEqual([['browser', 'terminal']]);
    expect(planTiles(['browser', 'terminal'], PANES.stackBelow)?.id).toBe('2h');
  });
  it('3 groups: one on top, two below (as drawn)', () => {
    expect(shape(['browser', 'terminal', 'diff'], 900)).toEqual([['browser'], ['terminal', 'diff']]);
  });
  it('4 groups: 2 by 2', () => {
    expect(shape(['browser', 'terminal', 'diff', 'files'], 900)).toEqual([['browser', 'terminal'], ['diff', 'files']]);
  });
  it('an area too narrow for two groups side by side becomes one column', () => {
    expect(shape(['browser', 'terminal', 'diff'], PANES.groupMinW * 2 - 1)).toEqual([['browser'], ['terminal'], ['diff']]);
  });
  it('groups come in a fixed order whatever order they were opened in, and Details is never a group', () => {
    const stack = (id: string, tabs: string[]) => ({ id, size: 1, tabs, active: tabs[0] });
    const old = parseLayout({ columns: [{ id: 'c', size: 1, stacks: [stack('s', ['info', 'files', 'terminal', 'diff', 'browser'])] }] });
    expect(groupKinds(old)).toEqual(['browser', 'terminal', 'diff', 'files']);
  });
  it('an old mixed strip of five tabs becomes one group per kind: nothing that was open is lost', () => {
    const l = parseLayout({ columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['terminal', 'files', 'diff', 'browser', 'info'], active: 'info' }] }] });
    expect(groupKinds(l).sort()).toEqual(['browser', 'diff', 'files', 'terminal']);
  });
  it('the Browser takes the larger share until dragged; a dragged weight wins', () => {
    const plan = planTiles(['browser', 'terminal'], 1200)!;
    const w = resolveWeights(plan, undefined).rows[0]!.cells;
    expect(w[0]!.weight).toBeGreaterThan(w[1]!.weight);
    const dragged = resolveWeights(plan, { [w[0]!.key]: 3, [w[1]!.key]: 1 }).rows[0]!.cells;
    expect([dragged[0]!.weight, dragged[1]!.weight]).toEqual([3, 1]);
    const three = resolveWeights(planTiles(['browser', 'terminal', 'diff'], 1200)!, undefined).rows;
    expect(three[0]!.weight).toBeGreaterThan(three[1]!.weight);
  });
  it('a drag moves one divider: the pair keeps its total weight and neither side goes under the minimum', () => {
    const r = dragPair(1.5, 1, 600, 400, 100, PANES.groupMinW);
    expect(r.a + r.b).toBeCloseTo(2.5);
    expect(r.a / r.b).toBeCloseTo(700 / 300);
    const far = dragPair(1, 1, 500, 500, 9999, PANES.groupMinW);
    expect(far.b / (far.a + far.b)).toBeCloseTo(PANES.groupMinW / 1000);
    const back = dragPair(1, 1, 500, 500, -9999, PANES.groupMinW);
    expect(back.a / (back.a + back.b)).toBeCloseTo(PANES.groupMinW / 1000);
  });
});
