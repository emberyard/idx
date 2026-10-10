import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DragCoordinator } from './drag';
import type { Point } from '../../shared/bridge';

function setup() {
  const moves: Array<[string, string, unknown]> = [];
  const broadcasts: unknown[] = [];
  const state = { over: undefined as string | undefined, cursor: { x: 5000, y: 5000 } as Point };
  const drag = new DragCoordinator({
    move: (p, to, o) => { moves.push([p, to, o]); },
    windowAt: () => state.over,
    cursor: () => state.cursor,
    broadcast: (a) => { broadcasts.push(a); },
    graceMs: 150,
  });
  return { drag, moves, broadcasts, state };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('DragCoordinator', () => {
  it('drop on another window moves the project at the index', async () => {
    const { drag, moves, broadcasts } = setup();
    drag.start('w1', 'p1');
    drag.drop('w2', 3);
    drag.end('w1');
    await vi.advanceTimersByTimeAsync(200);
    expect(moves).toEqual([['p1', 'w2', { index: 3 }]]);
    expect(broadcasts).toEqual([{ projectId: 'p1' }, null]);
  });

  it('end outside every window tears off into a new window at the cursor', async () => {
    const { drag, moves } = setup();
    drag.start('w1', 'p1');
    drag.end('w1');
    await vi.advanceTimersByTimeAsync(149);
    expect(moves).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(moves).toEqual([['p1', 'new', { at: { x: 5000, y: 5000 } }]]);
  });

  it('a drop arriving after end (IPC race) wins within the grace period', async () => {
    const { drag, moves } = setup();
    drag.start('w1', 'p1');
    drag.end('w1');
    drag.drop('w2', 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(moves).toEqual([['p1', 'w2', { index: 0 }]]);
  });

  it('end over the source window does nothing; over another window moves there', async () => {
    const a = setup();
    a.state.over = 'w1';
    a.drag.start('w1', 'p1');
    a.drag.end('w1');
    await vi.advanceTimersByTimeAsync(200);
    expect(a.moves).toEqual([]);

    const b = setup();
    b.state.over = 'w2';
    b.drag.start('w1', 'p1');
    b.drag.end('w1');
    await vi.advanceTimersByTimeAsync(200);
    expect(b.moves).toEqual([['p1', 'w2', {}]]);
  });

  it('drop onto the source window is a renderer-side reorder (no move)', () => {
    const { drag, moves } = setup();
    drag.start('w1', 'p1');
    drag.drop('w1', 2);
    expect(moves).toEqual([]);
  });
});
