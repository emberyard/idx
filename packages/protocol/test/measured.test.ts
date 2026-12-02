import { describe, expect, it } from 'vitest';
import type { Part } from '../src/schemas/index.js';
import { TURN_ACTUALS } from '../src/config.js';
import { chatClockLabel, chatMeasure, withCorrectedCosts, chatWallMs, measuredContext, measuredTitle, measureFigures, openTurnStartedAt, overExpectation, parseExpectation, sumMeasures, turnMeasure, withoutExpectation } from '../src/measured.js';

const usage = (o: Partial<Extract<Part, { type: 'usage' }>> = {}): Part => ({ type: 'usage', inputTokens: 1000, outputTokens: 12_400, durationMs: 833_000, costUsd: 0, totalCostUsd: 0, totalTokens: 0, ...o });
const sys = (...parts: Part[]) => ({ role: 'system', parts });

describe('IDX-662 measured figures', () => {
  it('a reply: IDX clock time, steps from worked, tokens and cost only where reported', () => {
    expect(turnMeasure(sys({ type: 'worked', durationMs: 833_000, toolCount: 48 }, usage({ costUsd: 0.42, cliDurationMs: 830_000 })))).toEqual({ ms: 833_000, steps: 48, outTokens: 12_400, costUsd: 0.42, cliMs: 830_000 });
    // IDX-755: when the CLI's duration and IDX wall time disagree, the worked part is the one clock.
    expect(turnMeasure(sys({ type: 'worked', durationMs: 360_000, toolCount: 2 }, usage({ durationMs: 277_000 })))?.ms).toBe(360_000);
    // Cursor: no usage at all, a worked part with no tools still carries the time
    expect(turnMeasure(sys({ type: 'worked', durationMs: 4_000, toolCount: 0 }))).toEqual({ ms: 4_000, steps: 0 });
    expect(turnMeasure(sys({ type: 'files_changed', files: [] }))).toBeNull();
    expect(turnMeasure({ role: 'user', parts: [{ type: 'text', text: 'hi' }] })).toBeNull();
  });
  it('figures leave out what was not reported, never 0 or "not measured"', () => {
    expect(measureFigures({ ms: 833_000, steps: 48, outTokens: 12_400, costUsd: 0.42 })).toBe('13m 53s, 48 steps, 12.4k tokens out, ≈ $0.42 agent estimate');
    expect(measureFigures({ ms: 4_000, steps: 1 })).toBe('4s, 1 step');
    expect(measureFigures({ ms: 3_720_000, steps: 0 })).toBe('1h 2m, 0 steps');
  });
  it('IDX-693: the calibration line after a real task: last reply only, hidden, told not to report it; never "use these as your actuals"', () => {
    const chat = chatMeasure([sys({ type: 'worked', durationMs: 60_000, toolCount: 2 }), sys({ type: 'worked', durationMs: 833_000, toolCount: 48 })]);
    const line = measuredContext([chat.last!], { metered: false });
    expect(line).toBe('<system-reminder>\nIDX timing, for calibrating your own future estimates only: last reply 13m 53s, 48 steps. The user already sees these figures in IDX. Do not quote, restate or comment on them, and do not write about the previous reply, unless the user asks.\n</system-reminder>');
    for (const gone of ['actuals', 'this chat so far', 'not measured', 'reports no cost']) expect(line).not.toContain(gone);
  });
  it('IDX-693: a quick reply (under 2 minutes) gives no line at all; several replies since the person wrote are summed first', () => {
    // The reply Rahul flagged narrated an 8 s, $0.08 turn: that turn now hands the agent nothing.
    expect(measuredContext([{ ms: 7_522, steps: 0, outTokens: 536, costUsd: 0.084716 }], { metered: false })).toBe('');
    expect(measuredContext([{ ms: TURN_ACTUALS.measured.calibrationMinMs - 1, steps: 3 }], { metered: true })).toBe('');
    const a = { ms: 60_000, steps: 1, costUsd: 0.1 }; const b = { ms: 70_000, steps: 2, costUsd: 0.2 };
    expect(measuredContext([a, b], { metered: true })).toContain('last 2 replies 2m 10s, 3 steps, ≈ $0.30 agent estimate.');
    expect(measuredContext([], { metered: true })).toBe('');
  });
  it('IDX-693 / ticket 147: a dollar figure only for a metered account (on a plan it is not a charge)', () => {
    const t = { ms: 300_000, steps: 4, outTokens: 2_000, costUsd: 0.42 };
    expect(measuredContext([t], { metered: false })).not.toContain('$');
    expect(measuredContext([t], { metered: true })).toContain('≈ $0.42 agent estimate');
    const chat = sumMeasures([t]);
    expect(measuredTitle(chat, 'Grok')).not.toContain('$');
    expect(measuredTitle(chat, 'Grok', { metered: true })).toContain('≈ $0.42 agent estimate');
  });
  it('the agent time sums only when every reply reported one; the header title names it beside IDX clock', () => {
    expect(sumMeasures([{ ms: 1, steps: 0, cliMs: 1 }, { ms: 1, steps: 0 }]).cliMs).toBeUndefined();
    const chat = sumMeasures([{ ms: 833_000, steps: 48, cliMs: 830_000 }]);
    expect(measuredTitle(chat, 'Claude')).toContain('This chat, measured by IDX: 13m 53s, 48 steps over 1 reply.');
    expect(measuredTitle(chat, 'Claude')).toContain('Claude itself reported 13m 50s for the same replies.');
  });
});

describe('IDX-755 one clock for a chat', () => {
  it('adds the open turn once, and the header uses one phrase for each state', () => {
    expect(chatWallMs(360_000, null)).toBe(360_000);
    expect(chatWallMs(360_000, { startedAt: 1_000, now: 61_000 })).toBe(420_000);
    expect(chatWallMs(0, { startedAt: 5_000, now: 4_000 })).toBe(0);
    expect(chatClockLabel(3_720_000, false)).toBe(TURN_ACTUALS.measured.chip('1h 2m'));
    expect(chatClockLabel(65_000, true)).toBe(TURN_ACTUALS.measured.workingFor('1m 5s'));
    expect(TURN_ACTUALS.measured.chip('1h 2m')).toBe('Worked 1h 2m');
    expect(TURN_ACTUALS.measured.workingFor('1m 5s')).toBe('Working for 1m 5s');
  });
  it('the open turn starts at the latest prompt after the last summary, and a queued message does not start it', () => {
    const summary = { role: 'system', ts: 50, parts: [{ type: 'worked' }] };
    expect(openTurnStartedAt([
      { role: 'user', ts: 10, parts: [{ type: 'text' }] },
      summary,
      { role: 'user', ts: 80, queued: true, parts: [{ type: 'text' }] },
      { role: 'assistant', ts: 90, parts: [{ type: 'text' }] },
    ])).toBe(90);
    expect(openTurnStartedAt([{ role: 'user', ts: 10, parts: [] }, summary])).toBeNull();
    expect(openTurnStartedAt([{ role: 'user', ts: 10, parts: [] }])).toBe(10);
    expect(openTurnStartedAt([
      { role: 'user', ts: 10, parts: [] },
      { role: 'assistant', ts: 20, parts: [] },
      { role: 'user', ts: 30, parts: [] },
      { role: 'assistant', ts: 40, parts: [] },
    ])).toBe(30);
  });
});

describe('IDX-693 the agent\'s expectation, read from its reply', () => {
  it('reads the first "Expected" line and its first duration, in the agent\'s own words', () => {
    // Real lines from the chat in IDX-693 (Grok, 28 Oct 2026).
    expect(parseExpectation('I’ll read the repo.\nExpected: about 8 minutes of agent time, a few minutes for you to read the map, clock finish around 8 minutes.')).toEqual({ loMs: 480_000, hiMs: 480_000, label: 'about 8 minutes' });
    expect(parseExpectation('Expected this reply: about 3 minutes, a few minutes for you to read it, roughly 3–4k tokens out and about $0.40.')).toMatchObject({ hiMs: 180_000, label: 'about 3 minutes' });
    expect(parseExpectation('**Expected:** 3–4 min')).toEqual({ loMs: 180_000, hiMs: 240_000, label: '3–4 min' });
    expect(parseExpectation('- Expected time: ~20m, then a review')).toMatchObject({ hiMs: 1_200_000, label: '~20m' });
    expect(parseExpectation('Expected: 1.5 hours')).toMatchObject({ hiMs: 5_400_000 });
    expect(parseExpectation('Expected: 45s')).toMatchObject({ hiMs: 45_000 });
  });
  it('never reads a time out of other prose, a cost, a token count or step count', () => {
    expect(parseExpectation('I expected 3 minutes, it took 5 minutes.')).toBeNull();
    expect(parseExpectation('Last reply was 8s and about $0.08, against no fresh estimate in that reply.')).toBeNull();
    expect(parseExpectation('Expected: about $0.15 and 3k tokens, 5 steps')).toBeNull();
    expect(parseExpectation('')).toBeNull();
  });
  it('over = more than 25% above the upper end', () => {
    const e = parseExpectation('Expected: 2-4 minutes')!;
    expect(overExpectation(e, 300_000)).toBe(false);
    expect(overExpectation(e, 300_001)).toBe(true);
  });
});

describe('IDX-739 the Expected line is display-only', () => {
  it('drops only the line parseExpectation reads, keeping every other word and line', () => {
    expect(withoutExpectation('Checking.\nExpected: about 8 minutes\nStarting.')).toBe('Checking.\nStarting.');
    expect(withoutExpectation('Expected: 3-4 min')).toBe('');
    expect(withoutExpectation('**Expected this reply:** 3\u20134 min\n\nThen the work.')).toBe('Then the work.');
    expect(withoutExpectation('Para one.\n\nExpected: 2m\n\nPara two.')).toBe('Para one.\n\nPara two.');
  });
  it('leaves text without a readable expectation exactly as written', () => {
    for (const t of ['I expected 3 files', 'Expected: soon', 'nothing here', '']) expect(withoutExpectation(t)).toBe(t);
    expect(withoutExpectation('Expected: 1m\nExpected: 9m')).toBe('Expected: 9m');
  });
  it('agrees with parseExpectation on which line it is', () => {
    const t = 'a\nExpected: soon\nExpected: 5 min\nb';
    expect(parseExpectation(t)?.label).toBe('5 min');
    expect(withoutExpectation(t)).toBe('a\nExpected: soon\nb');
  });
});

describe('IDX-1519 a running total is not one reply\'s cost', () => {
  // Shape found in a real chat: after a resume the CLI restored the earlier total, and the old driver booked it as that reply's cost.
  const reply = (cost: number, total: number) => sys({ type: 'worked', durationMs: 10_000, toolCount: 1 }, usage({ costUsd: cost, totalCostUsd: total, outputTokens: 900 }));
  const chat = [reply(1.4, 1.4), reply(5.6, 7.0), reply(2.7, 9.7), reply(10.1, 10.1) /* resumed: restored total booked whole, real reply 0.4 */, reply(7.6, 17.7)];
  it('sums to the running total, not more', () => {
    const stored = chat.reduce((n, m) => n + (m.parts.find((p) => p.type === 'usage') as { costUsd: number }).costUsd, 0);
    expect(stored).toBeCloseTo(27.4, 6); // before: the chat shows $27.40 for $17.70 of real spend
    expect(chatMeasure(chat).costUsd).toBeCloseTo(17.7, 6); // after
  });
  it('a reply costs the change in the total; a total that went down started over; the first reply of a window keeps its figure', () => {
    const fixed = withCorrectedCosts([reply(8, 8), reply(40, 50), reply(3, 3), reply(0.5, 3.5)]);
    expect(fixed.map((m) => (m.parts.find((p) => p.type === 'usage') as { costUsd: number }).costUsd)).toEqual([8, 42, 3, 0.5]);
  });
  it('keeps what was not reported: no total, a zero total, a null cost stay as stored; tokens are never touched; same array when nothing changes', () => {
    const msgs = [reply(1, 1), sys(usage({ costUsd: null, totalCostUsd: null })), sys(usage({ costUsd: 0, totalCostUsd: 0 })), reply(2, 3)];
    expect(withCorrectedCosts(msgs)).toBe(msgs);
    const fixed = withCorrectedCosts([reply(1, 1), reply(9, 4)]);
    expect((fixed[1]!.parts.find((p) => p.type === 'usage') as { costUsd: number; outputTokens: number }).outputTokens).toBe(900);
  });
});
