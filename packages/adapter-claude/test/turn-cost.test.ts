import { describe, expect, it } from 'vitest';
import { TurnTracker } from '../src/turn.js';
import { result } from './fixtures/builders.js';

// IDX-1519. The SDK's `total_cost_usd` is a running total for the call, and since Claude Code 2.1.277 a resumed or forked call starts
// from the session's earlier spend (https://code.claude.com/docs/en/agent-sdk/cost-tracking). One reply's cost is the change in it.
const ctx = { interrupted: false, durationMs: 1000, summaryId: 'turn:x', sessionId: 'idx-s1', now: 5 };
const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } as never;
const cost = (t: TurnTracker, total: number): number | undefined => {
  const p = t.finish(result({ usage, total_cost_usd: total }), ctx).summary?.parts.find((x) => x.type === 'usage');
  return p?.type === 'usage' ? p.costUsd ?? undefined : undefined;
};

describe('IDX-1519: a reply is booked at what it cost, once', () => {
  it('replies of one process sum to the final running total, not to the sum of running totals', () => {
    const t = new TurnTracker();
    const replies = [0.4, 1.1, 2.0, 2.6].map((total) => cost(t, total)!);
    expect(replies.reduce((a, b) => a + b, 0)).toBeCloseTo(2.6, 6);
  });
  it('a resumed chat seeded with its stored total books only the new spend on its first reply', () => {
    const first = new TurnTracker();
    cost(first, 480);
    // the chat is resumed in a new process: the CLI restores 480 into its total
    const resumed = new TurnTracker();
    resumed.seedTotalCost(480);
    expect(cost(resumed, 480.8)).toBeCloseTo(0.8, 6);
    expect(cost(resumed, 481.1)).toBeCloseTo(0.3, 6);
  });
  it('before the fix a resume booked the whole history (the unseeded tracker)', () => {
    expect(cost(new TurnTracker(), 480.8)).toBeCloseTo(480.8, 6); // what no seed does: the reason the seed exists
  });
  it('a CLI that does not restore the total on resume (total starts over, below the seed) books its own spend, not 0', () => {
    const t = new TurnTracker();
    t.seedTotalCost(480);
    expect(cost(t, 0.7)).toBeCloseTo(0.7, 6);
    expect(cost(t, 1.0)).toBeCloseTo(0.3, 6);
  });
  it('a sub-agent turn is counted once: its calls are in the one total, its events add nothing', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'agent1', name: 'Agent', input: {} });
    t.observe({ kind: 'toolUse', id: 'sub1', name: 'Read', input: {}, sub: true, parent: 'agent1' });
    expect(cost(t, 3.0)).toBeCloseTo(3.0, 6); // parent total already includes the sub-agent
    expect(cost(t, 3.5)).toBeCloseTo(0.5, 6);
  });
  it('not reported stays not reported and does not move the baseline (a crash result with zeroed fields)', () => {
    const t = new TurnTracker();
    t.seedTotalCost(10);
    expect(cost(t, 0)).toBe(0); // the ledger stores 0 as NULL
    expect(cost(t, 10.25)).toBeCloseTo(0.25, 6);
  });
});
