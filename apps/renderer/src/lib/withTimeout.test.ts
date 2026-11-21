import { afterEach, expect, it, vi } from 'vitest';
import { withTimeout } from './withTimeout';

afterEach(() => { vi.useRealTimers(); });

// ticket 1274 (real-app sweep D40): Files and Changes stayed on loading bars forever when the host never answered.
it('an answer that never comes becomes an error after the time limit; an answer in time passes through', async () => {
  vi.useFakeTimers();
  const never = withTimeout(new Promise<number>(() => undefined), 5, 'too slow');
  const caught = never.catch((e: unknown) => (e as Error).message);
  vi.advanceTimersByTime(6);
  await expect(caught).resolves.toBe('too slow');
  await expect(withTimeout(Promise.resolve(3), 5, 'too slow')).resolves.toBe(3);
  await expect(withTimeout(Promise.reject(new Error('no')), 5, 'too slow')).rejects.toThrow('no');
});
