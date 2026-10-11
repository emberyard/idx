import { describe, expect, it } from 'vitest';
import { WindowModel } from './window-model';

const B = { x: 0, y: 0, width: 800, height: 600 };
function model() {
  const m = new WindowModel();
  m.upsert({ id: 'w1', bounds: B, projectIds: ['a', 'b', 'c'], activeProjectId: 'b', layout: null });
  m.upsert({ id: 'w2', bounds: B, projectIds: ['d'], activeProjectId: 'd', layout: null });
  return m;
}

describe('WindowModel', () => {
  it('get returns a copy', () => {
    const m = model();
    m.get('w1')!.projectIds.push('zzz');
    expect(m.get('w1')!.projectIds).toEqual(['a', 'b', 'c']);
  });
  it('windowOf finds the owning window', () => {
    expect(model().windowOf('d')).toBe('w2');
    expect(model().windowOf('nope')).toBeUndefined();
  });
  it('detaching the active project activates its neighbour', () => {
    const m = model();
    expect(m.detachProject('b')).toEqual({ from: 'w1', sourceEmpty: false });
    expect(m.get('w1')).toMatchObject({ projectIds: ['a', 'c'], activeProjectId: 'c' });
  });
  it('detaching the last project empties the window', () => {
    const m = model();
    expect(m.detachProject('d')).toEqual({ from: 'w2', sourceEmpty: true });
    expect(m.get('w2')).toMatchObject({ projectIds: [], activeProjectId: null });
  });
  it('attach inserts at index, de-duplicates and activates', () => {
    const m = model();
    m.attachProject('w2', 'x', 0);
    expect(m.get('w2')).toMatchObject({ projectIds: ['x', 'd'], activeProjectId: 'x' });
    m.attachProject('w2', 'x');
    expect(m.get('w2')!.projectIds).toEqual(['d', 'x']);
  });
  it('patch normalises an active project that is not in the list', () => {
    const m = model();
    expect(m.patch('w1', { projectIds: ['a', 'a', 'c'] })).toMatchObject({ projectIds: ['a', 'c'], activeProjectId: 'a' });
    expect(m.patch('w1', { layout: { x: 1 } })!.layout).toEqual({ x: 1 });
    expect(m.patch('nope', {})).toBeUndefined();
  });
  it('patch passes an explicit null active project (Home, IDX-25) through unchanged', () => {
    const m = model();
    expect(m.patch('w1', { activeProjectId: null })).toMatchObject({ activeProjectId: null });
    expect(m.patch('w1', { layout: { y: 2 } })).toMatchObject({ activeProjectId: null });
  });
});
