import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { chatTotals } from './chatTotals';
import { modelsUsed } from './usage';

// IDX-1519: the read-side correction applies only to an agent whose total is the CLI's restored running total (Claude), and never to a reply
// the repair already rewrote.
const NOW = Date.UTC(2026, 11, 2);
const reply = (n: number, cost: number, total: number, extra: Partial<Extract<Part, { type: 'usage' }>> = {}): Message => ({
  id: `u${n}`, sessionId: 's1', role: 'system', ts: n,
  parts: [{ type: 'worked', durationMs: 10, toolCount: 1 }, { type: 'usage', inputTokens: 100, outputTokens: 50, durationMs: 10, totalTokens: 150, model: 'm', costUsd: cost, totalCostUsd: total, ...extra }],
} as Message);
// a resume restored 7.0; the old driver booked the whole 7.4 as that reply's cost (real 0.4)
const stored = [reply(1, 1.4, 1.4), reply(2, 5.6, 7.0), reply(3, 7.4, 7.4), reply(4, 7.6, 15.0)];
// the totals cache is keyed on the first message (a chat has one agent), so each case reads its own copy
const fresh = (): Message[] => stored.map((m) => ({ ...m }));

describe('the read side corrects only Claude, only what was not repaired', () => {
  it('Claude: the chat totals and the model list count the resume once', () => {
    expect(chatTotals(fresh(), NOW, 'claude').costUsd).toBeCloseTo(15.0, 6);
    expect(modelsUsed(fresh(), 'claude')[0]!.costUsd).toBeCloseTo(15.0, 6);
  });
  it('another agent, or one the caller does not name, keeps what it stored (its total is its own per-launch sum)', () => {
    expect(chatTotals(fresh(), NOW, 'grok').costUsd).toBeCloseTo(22.0, 6);
    expect(chatTotals(fresh(), NOW).costUsd).toBeCloseTo(22.0, 6);
    expect(modelsUsed(fresh(), 'grok')[0]!.costUsd).toBeCloseTo(22.0, 6);
  });
  it('a repaired chat is read as stored: same figures, no second correction', () => {
    const repaired = [reply(1, 1.4, 1.4), reply(2, 5.6, 7.0), reply(3, 0.4, 7.4, { costAsStoredUsd: 7.4 }), reply(4, 7.6, 15.0)];
    expect(chatTotals(repaired, NOW, 'claude').costUsd).toBeCloseTo(15.0, 6);
    expect(chatTotals(repaired, NOW, undefined).costUsd).toBeCloseTo(15.0, 6);
  });
});
