import { describe, expect, it } from 'vitest';
import { TURN_ACTUALS } from '#config';
import type { Message, Part } from '../host/rpc';
import { chatTotals } from './chatTotals';
import { costText, hasCost } from './usage';

/** IDX-1167: Codex reports no cost. Unknown is never 0 (free): no total adds it, and every figure says it is not measured. */
const unknown = { costUsd: null, totalCostUsd: null } as const;
const codexTurn = (n: number, extra: Partial<Extract<Part, { type: 'usage' }>> = {}): Message => ({
  id: `u${n}`, sessionId: 's1', role: 'system', ts: n,
  parts: [{ type: 'usage', inputTokens: 100, outputTokens: 50, durationMs: 10, totalTokens: 150, model: 'codex-model-without-a-price-row', ...unknown, ...extra }],
} as Message);

describe('a Codex chat with unknown cost', () => {
  it('leaves the total out and counts the reply as unpriced (never adds 0 as if it were a cost)', () => {
    const t = chatTotals([codexTurn(1), codexTurn(2)], Date.UTC(2026, 10, 11));
    expect(t.turns).toBe(2);
    expect(t.reported).toBe(false);
    expect(t.estimated).toBe(false);
    expect(t.costUsd).toBe(0);
    expect(t.unpriced).toBe(2); // "2 replies have no price on file and are left out"
  });

  it('a known cost beside an unknown one still labels the unknown one as left out', () => {
    const known = { ...codexTurn(3), parts: [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, totalTokens: 2, costUsd: 0.5, totalCostUsd: 0.5 }] } as Message;
    const t = chatTotals([known, codexTurn(4)], Date.UTC(2026, 10, 11));
    expect(t.costUsd).toBe(0.5);
    expect(t.reported).toBe(true);
    expect(t.unpriced).toBe(1);
  });

  it('the footer says "cost not measured", never a dollar figure', () => {
    expect(hasCost(unknown)).toBe(false);
    expect(costText(unknown, true)).toBe(TURN_ACTUALS.costNotMeasured);
    expect(costText({ costUsd: null, totalCostUsd: 2 }, true)).toBe(TURN_ACTUALS.costNotMeasured);
  });
});
