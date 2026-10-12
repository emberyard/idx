import { describe, expect, it } from 'vitest';
import { planRestore } from './restore-planner';
import type { SavedWindow } from './types';

const AREA = { x: 0, y: 25, width: 1728, height: 1092 };
const OPTS = { min: { width: 720, height: 480 }, topBarPx: 52 };
const win = (id: string, projectIds: string[], active: string | null = projectIds[0] ?? null, bounds = { x: 100, y: 100, width: 1200, height: 800 }): SavedWindow =>
  ({ id, bounds, projectIds, activeProjectId: active, layout: { id } });

describe('planRestore', () => {
  it('opens windows whose projects all exist, preserving order and layout', () => {
    const plan = planRestore([win('w1', ['a', 'b'], 'b'), win('w2', ['c'])], new Set(['a', 'b', 'c']), [AREA], OPTS);
    expect(plan.open.map((w) => [w.id, w.projectIds, w.activeProjectId, w.layout])).toEqual([
      ['w1', ['a', 'b'], 'b', { id: 'w1' }],
      ['w2', ['c'], 'c', { id: 'w2' }],
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it('skips a window whose projects are all missing, with a reason', () => {
    const plan = planRestore([win('w1', ['gone1', 'gone2'])], new Set(['a']), [AREA], OPTS);
    expect(plan.open).toEqual([]);
    expect(plan.skipped).toEqual([{ id: 'w1', reason: 'all projects missing: gone1, gone2' }]);
  });

  it('skips tombstoned (user-closed) windows', () => {
    const plan = planRestore([win('w1', [], null)], new Set(['a']), [AREA], OPTS);
    expect(plan.skipped).toEqual([{ id: 'w1', reason: 'window has no projects (closed by user)' }]);
  });

  it('prunes missing projects and falls back the active project', () => {
    const plan = planRestore([win('w1', ['a', 'gone'], 'gone')], new Set(['a']), [AREA], OPTS);
    expect(plan.open[0]).toMatchObject({ projectIds: ['a'], activeProjectId: 'a' });
    expect(plan.notes).toEqual(['window w1: dropped missing projects gone']);
  });

  it('a window saved on Home (activeProjectId null) restores to Home with its tabs (IDX-25)', () => {
    const plan = planRestore([win('w1', ['a', 'b'], null)], new Set(['a', 'b']), [AREA], OPTS);
    expect(plan.open[0]).toMatchObject({ projectIds: ['a', 'b'], activeProjectId: null });
  });

  it('never restores one project into two windows', () => {
    const plan = planRestore([win('w1', ['a']), win('w2', ['a', 'b'])], new Set(['a', 'b']), [AREA], OPTS);
    expect(plan.open.map((w) => w.projectIds)).toEqual([['a'], ['b']]);
    expect(plan.notes).toEqual(['window w2: dropped projects already restored elsewhere a']);
  });

  it('clamps bounds of windows from a disconnected display', () => {
    const plan = planRestore([win('w1', ['a'], 'a', { x: 3000, y: 100, width: 1200, height: 800 })], new Set(['a']), [AREA], OPTS);
    expect(plan.open[0]!.bounds).toEqual({ x: 264, y: 171, width: 1200, height: 800 });
  });
});

describe('Polish A: empty Home windows', () => {
  const A = [{ x: 0, y: 25, width: 1728, height: 1092 }];
  const O = { min: { width: 800, height: 600 }, topBarPx: 52 };
  const w = (id: string, layout: unknown) => ({ id, bounds: { x: 100, y: 100, width: 1200, height: 800 }, projectIds: [], activeProjectId: null, layout });
  it('a tab-less Home window open at quit restores; a user-closed or legacy empty record does not', () => {
    const plan = planRestore([w('home', { emptyHome: true }), w('closed', { emptyHome: true, closedByUser: true }), w('legacy', {})], new Set(), A, O);
    expect(plan.open.map((x) => x.id)).toEqual(['home']);
    expect(plan.skipped.map((x) => x.id)).toEqual(['closed', 'legacy']);
  });
});
