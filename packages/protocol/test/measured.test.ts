import { describe, expect, it } from 'vitest';
import type { Part } from '../src/schemas/index.js';
import { chatMeasure, measuredContext, measuredTitle, measureFigures, sumMeasures, turnMeasure } from '../src/measured.js';

const usage = (o: Partial<Extract<Part, { type: 'usage' }>> = {}): Part => ({ type: 'usage', inputTokens: 1000, outputTokens: 12_400, durationMs: 833_000, costUsd: 0, totalCostUsd: 0, totalTokens: 0, ...o });
const sys = (...parts: Part[]) => ({ role: 'system', parts });

describe('IDX-662 measured figures', () => {
  it('a turn: IDX clock time, steps from worked, tokens and cost only where reported', () => {
    expect(turnMeasure(sys({ type: 'worked', durationMs: 833_000, toolCount: 48 }, usage({ costUsd: 0.42, cliDurationMs: 830_000 })))).toEqual({ ms: 833_000, steps: 48, outTokens: 12_400, costUsd: 0.42, cliMs: 830_000 });
    // Cursor: no usage at all, a worked part with no tools still carries the time
    expect(turnMeasure(sys({ type: 'worked', durationMs: 4_000, toolCount: 0 }))).toEqual({ ms: 4_000, steps: 0 });
    expect(turnMeasure(sys({ type: 'files_changed', files: [] }))).toBeNull();
    expect(turnMeasure({ role: 'user', parts: [{ type: 'text', text: 'hi' }] })).toBeNull();
  });
  it('figures leave out what was not reported, never 0 or "not measured"', () => {
    expect(measureFigures({ ms: 833_000, steps: 48, outTokens: 12_400, costUsd: 0.42 })).toBe('13m 53s, 48 steps, 12.4k tokens out, ≈ $0.42 CLI estimate');
    expect(measureFigures({ ms: 4_000, steps: 1 })).toBe('4s, 1 step');
    expect(measureFigures({ ms: 3_720_000, steps: 0 })).toBe('1h 2m, 0 steps');
  });
  it('the context line: last turn + chat so far, wrapped as hidden context; says once why cost is missing', () => {
    const chat = chatMeasure([sys({ type: 'worked', durationMs: 60_000, toolCount: 2 }), sys({ type: 'worked', durationMs: 833_000, toolCount: 48 })]);
    const line = measuredContext([chat.last!], chat);
    expect(line).toMatch(/^<system-reminder>\nIDX measured \(its own clock; use these as your actuals\): last turn 13m 53s, 48 steps; this chat so far 14m 53s, 50 steps over 2 turns\. This CLI reports no cost, so cost is left out\./);
    expect(line).not.toContain('not measured');
    expect(line.endsWith('</system-reminder>')).toBe(true);
  });
  it('several turns since the person wrote (a CLI that went on by itself) are summed; no turn since = no line', () => {
    const a = { ms: 10_000, steps: 1, costUsd: 0.1 }; const b = { ms: 20_000, steps: 2, costUsd: 0.2 };
    expect(measuredContext([a, b], sumMeasures([a, b]))).toContain('last 2 turns 30s, 3 steps, ≈ $0.30 CLI estimate');
    expect(measuredContext([a, b], sumMeasures([a, b]))).not.toContain('reports no cost');
    expect(measuredContext([], sumMeasures([a]))).toBe('');
  });
  it('the CLI time sums only when every turn reported one; the header title names it beside IDX clock', () => {
    expect(sumMeasures([{ ms: 1, steps: 0, cliMs: 1 }, { ms: 1, steps: 0 }]).cliMs).toBeUndefined();
    const chat = sumMeasures([{ ms: 833_000, steps: 48, cliMs: 830_000 }]);
    expect(measuredTitle(chat, 'Claude')).toContain('This chat, measured by IDX: 13m 53s, 48 steps over 1 turn.');
    expect(measuredTitle(chat, 'Claude')).toContain('Claude itself reported 13m 50s for the same turns.');
  });
});
