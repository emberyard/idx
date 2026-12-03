import { describe, expect, it } from 'vitest';
import type { ActivityQuery } from '@idx/protocol/observability';
import { ledgerParams, openEnd } from './usageModel';

// IDX-1621: the Usage tab asked for "up to the moment the page opened", so a reply made after that moment showed "0 replies" beside "1 reply recorded".
const at = (d: number, h = 12, m = 0, s = 0): number => new Date(2026, 11, d, h, m, s).getTime();
const q = (o: Partial<ActivityQuery>): ActivityQuery => ({ sinceMs: at(1, 0), untilMs: null, groupBy: 'cli', scope: 'app', limit: 100, ...o });

describe('the end of a range that reaches today', () => {
  it('is the end of today, so a reply made after the page opened is inside it', () => {
    const opened = at(3, 10);
    const reply = at(3, 10, 0, 5);
    const to = ledgerParams(q({}), 'cli', opened, 50).to;
    expect(reply).toBeGreaterThanOrEqual(opened + 1); // the old end, now + 1, left it out
    expect(reply).toBeLessThan(to);
    expect(to).toBe(at(4, 0));
  });
  it('a custom range ending today (its end was now + 1) gets the same end', () => {
    const opened = at(3, 10);
    expect(ledgerParams(q({ untilMs: opened + 1 }), 'cli', opened, 50).to).toBe(at(4, 0));
  });
  it('a past range keeps its own exclusive end', () => {
    expect(openEnd(at(3, 0), at(5, 9))).toBe(at(3, 0));
    expect(ledgerParams(q({ sinceMs: at(1, 0), untilMs: at(2, 0) }), 'cli', at(5, 9), 50).to).toBe(at(2, 0));
  });
});
