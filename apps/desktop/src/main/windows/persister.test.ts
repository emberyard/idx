import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowPersister } from './persister';
import type { SavedWindow } from './types';

const w = (id: string, projectIds: string[] = ['a']): SavedWindow => ({ id, bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds, activeProjectId: null, layout: null });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('WindowPersister', () => {
  it('drops every write before arm() (no startup race)', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.schedule('w1', () => w('w1'));
    await p.saveNow(w('w1'));
    await vi.advanceTimersByTimeAsync(1000);
    await p.flush();
    expect(save).not.toHaveBeenCalled();
  });

  it('debounces and coalesces per window, saving the latest snapshot', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.arm();
    p.schedule('w1', () => w('w1', ['a']));
    p.schedule('w1', () => w('w1', ['a', 'b']));
    p.schedule('w2', () => w('w2'));
    await vi.advanceTimersByTimeAsync(399);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save.mock.calls.map(([x]) => [x.id, x.projectIds])).toEqual([['w1', ['a', 'b']], ['w2', ['a']]]);
  });

  it('flush saves pending immediately and skips vanished windows', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.arm();
    p.schedule('w1', () => w('w1'));
    p.schedule('gone', () => undefined);
    await p.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('logs and swallows save errors', async () => {
    const log = vi.fn();
    const p = new WindowPersister(async () => { throw new Error('boom'); }, 0, log);
    p.arm();
    await p.saveNow(w('w1'));
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('boom'));
  });

  it('cancel drops a pending save for a window that is going away', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.arm();
    p.schedule('w1', () => w('w1'));
    p.cancel('w1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
  });

  it('scheduleNow writes a structural change at once (IDX-431), before any debounce', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.arm();
    p.scheduleNow('w1', () => w('w1', ['a', 'b']));
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls.map(([x]) => x.projectIds)).toEqual([['a', 'b']]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('scheduleNow is dropped before arm()', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.scheduleNow('w1', () => w('w1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(save).not.toHaveBeenCalled();
  });

  it('size changes still debounce after a structural write', async () => {
    const save = vi.fn(async (_w: SavedWindow) => {});
    const p = new WindowPersister(save, 400, () => {});
    p.arm();
    p.scheduleNow('w1', () => w('w1'));
    await vi.advanceTimersByTimeAsync(0);
    save.mockClear();
    p.schedule('w1', () => w('w1'));
    await vi.advanceTimersByTimeAsync(399);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
