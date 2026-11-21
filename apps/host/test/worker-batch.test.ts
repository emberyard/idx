import { describe, expect, it } from 'vitest';
import { WorkerBatch } from '../src/sessions/worker-batch.js';

describe('one approval for a batch of workers', () => {
  it('the first start is the card, later ones fold, and a grant covers the rest of the turn', () => {
    const b = new WorkerBatch();
    expect(b.see('s', 'p1')).toBe('card');
    expect(b.see('s', 'p1')).toBe('card');
    expect(b.see('s', 'p2')).toBe('fold');
    expect(b.see('s', 'p3')).toBe('fold');
    expect(b.takeFolded('s', 'other')).toEqual([]);
    expect(b.takeFolded('s', 'p1')).toEqual(['p2', 'p3']);
    expect(b.takeFolded('s', 'p1')).toEqual([]);
    b.grantTurn('s');
    expect(b.see('s', 'p4')).toBe('allow');
    b.endTurn('s');
    expect(b.see('s', 'p5')).toBe('card');
    b.revoke('s');
    expect(b.see('s', 'p6')).toBe('card');
  });
});
