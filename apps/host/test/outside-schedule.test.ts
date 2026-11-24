import { afterEach, describe, expect, it, vi } from 'vitest';
import { OUTSIDE_CHATS } from '@idx/protocol/config';
import { OutsideChatsService } from '../src/outside/outside-service.js';

describe('OutsideService schedule', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('a second start replaces the first timer, and stop cancels it', async () => {
    vi.useFakeTimers();
    const list = vi.fn(() => []);
    const svc = new OutsideChatsService({
      db: {} as never, log: () => undefined, now: () => 0,
      projects: { list, get: () => { throw new Error('no'); } },
      sessions: {} as never, search: {} as never,
      labs: { subscribe: () => () => undefined, allows: () => true } as never,
    });
    svc.start();
    svc.start();
    svc.stop();
    await vi.advanceTimersByTimeAsync(OUTSIDE_CHATS.background.firstMs + 1000);
    expect(list).not.toHaveBeenCalled();
  });
});
