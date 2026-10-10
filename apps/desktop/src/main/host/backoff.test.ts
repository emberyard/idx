import { describe, expect, it } from 'vitest';
import { Backoff } from './backoff';

describe('Backoff', () => {
  it('doubles from base and caps at max', () => {
    const b = new Backoff(500, 30_000);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(() => b.next())).toEqual([500, 1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(b.attempts).toBe(8);
  });
  it('reset starts over at base', () => {
    const b = new Backoff(500, 30_000);
    b.next(); b.next();
    b.reset();
    expect(b.next()).toBe(500);
  });
});
