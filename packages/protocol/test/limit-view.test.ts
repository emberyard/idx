import { describe, expect, it } from 'vitest';
import { CONTEXT_METER, LIMIT_VIEW } from '../src/config-limits.js';
import { ACCOUNTS } from '../src/config.js';
import { contextLevel, limitBar, limitBarOf, limitFigureText, limitLeft, limitPercentText, limitResetText, limitSentence, limitUsed, limitView, limitWindowName } from '../src/limit-view.js';
import type { AccountUsage } from '../src/schemas/entities.js';

// The Claude account of 26 Nov 2026, 18:47 local, as stored (percents and times only). Claude's own page at that moment:
// Current session 12% (resets 23:40), This week 81% (resets Fri 03:30), Fable 14% (resets Fri 03:30).
const at = (h: number, m: number, d = 26): number => new Date(2026, 10, d, h, m).getTime();
const NOW = at(18, 47);
const dubmate: AccountUsage = {
  accountId: 'ca3104d9',
  updatedAt: at(18, 47),
  windows: [
    { id: 'five_hour', percent: 12, resetsAt: at(23, 40), at: at(18, 47) },
    { id: 'seven_day', percent: 81, resetsAt: at(3, 30, 27), at: at(18, 47) },
    { id: 'seven_day_overage_included', percent: 13, resetsAt: at(3, 30, 27), at: at(18, 47) },
    { id: 'seven_day_model_fable', percent: 14, resetsAt: at(3, 30, 27), at: at(18, 47) },
  ],
};

describe('one limit view', () => {
  it('names the tightest window, keeps the vendor order, and hides the window no vendor explains', () => {
    const v = limitView(dubmate, NOW);
    expect(v.windows.map((w) => w.name)).toEqual(['5-hour window', 'This week', 'Fable this week']);
    expect(v.tightest).toMatchObject({ id: 'seven_day', name: 'This week', used: 81, left: 19, state: 'near' });
    // IDX-1549: the words give both shares; the tight form keeps what is left.
    expect(limitFigureText(v.tightest!)).toBe('81% used · 19% left');
    expect(limitFigureText(v.tightest!, true)).toBe('19% left');
    expect(v.tightest!.used).toBe(81);
    expect(limitPercentText(100)).toBe('0% left');
  });

  it('the sentence beside the row never carries a figure of its own', () => {
    const s = limitSentence(limitView(dubmate, NOW).tightest);
    expect(s).toBe('This week: close to the limit.');
    expect(s).not.toMatch(/\d/);
  });

  it('a reset hours away is a clock with the day; a close one is a duration', () => {
    const v = limitView(dubmate, NOW);
    expect(v.windows.find((w) => w.id === 'seven_day')!.reset).toBe('Tomorrow 03:30');
    expect(v.windows.find((w) => w.id === 'five_hour')!.reset).toBe('Today 23:40');
    expect(limitResetText(at(20, 2), NOW)).toBe('in 1 h 15 min');
    expect(limitResetText(at(18, 50), NOW)).toBe('in 3 min');
    expect(limitResetText(at(3, 30, 28), NOW)).toBe('Sat 03:30');
    expect(limitResetText(at(3, 30, 4 + 30), NOW)).toMatch(/^\w{3} \d{1,2} \w{3} 03:30$/);
    expect(limitResetText(at(18, 40), NOW)).toBeUndefined();
  });

  it('every figure carries its own reading time: an older one says its age and is never the warning sentence', () => {
    const old: AccountUsage = { ...dubmate, updatedAt: NOW, windows: [{ id: 'seven_day', percent: 79, resetsAt: at(3, 30, 27), at: at(18, 1) }, { id: 'five_hour', percent: 12, resetsAt: at(23, 40), at: NOW }] };
    const v = limitView(old, NOW);
    const week = v.windows.find((w) => w.id === 'seven_day')!;
    expect(week).toMatchObject({ stale: true, age: 'as of 46 min ago' });
    expect(v.windows.find((w) => w.id === 'five_hour')!.stale).toBe(false);
    expect(limitSentence(week)).toBeUndefined();
  });

  it('unknown is "Not reported", never 0 and never 100', () => {
    expect(limitUsed(undefined)).toBeUndefined();
    expect(limitLeft(undefined)).toBeUndefined();
    expect(limitFigureText({ used: undefined, reached: false })).toBe('Not reported');
    expect(limitView({ accountId: 'a', updatedAt: NOW, windows: [{ id: 'seven_day', resetsAt: at(3, 30, 27) }] }, NOW).tightest).toBeUndefined();
    expect(limitView(undefined, NOW)).toEqual({ windows: [], tightest: undefined });
  });

  it('a per-model window binds only its model; a reached verdict wins over any percentage', () => {
    const u: AccountUsage = { ...dubmate, windows: [{ id: 'seven_day', percent: 50, resetsAt: at(3, 30, 27) }, { id: 'seven_day_model_fable', percent: 95, resetsAt: at(3, 30, 27) }] };
    expect(limitView(u, NOW, { model: 'claude-fable-5-2' }).tightest!.name).toBe('Fable this week');
    expect(limitView(u, NOW, { model: 'claude-sonnet-5' }).tightest!.name).toBe('This week');
    const hit: AccountUsage = { ...dubmate, windows: [{ id: 'five_hour', percent: 40, resetsAt: at(23, 40), status: 'rejected' }, { id: 'seven_day', percent: 90, resetsAt: at(3, 30, 27) }] };
    expect(limitView(hit, NOW).tightest).toMatchObject({ id: 'five_hour', reached: true, state: 'reached' });
    expect(limitFigureText(limitView(hit, NOW).tightest!)).toBe('Limit reached');
  });

  it('names the other agents\' windows the same way', () => {
    expect(limitWindowName('weekly')).toBe('This week');
    expect(limitWindowName('gemini_models_5h')).toBe('Gemini Models · 5-hour window');
    expect(limitWindowName('claude_and_gpt_models_weekly')).toBe('Claude and GPT Models this week');
    expect(limitWindowName('plan_weekly')).toBe('Plan');
    expect(limitWindowName('monthly')).toBe('This month');
  });
});

describe('one visual rule for a plan-limit bar', () => {
  it('the fill is what is USED and agrees with the words, for every share the owner saw', () => {
    const rows = [0, 12, 45, 81, 91, 100].map((used) => limitBar({ percent: used }));
    expect(rows.map((b) => b.used)).toEqual([0, 12, 45, 81, 91, 100]);
    expect(rows.map((b) => b.left)).toEqual([100, 88, 55, 19, 9, 0]);
    expect(rows.map((b) => b.state)).toEqual(['ok', 'ok', 'ok', 'near', 'near', 'reached']);
    expect(rows.map((b) => b.figure)).toEqual(['0% used · 100% left', '12% used · 88% left', '45% used · 55% left', '81% used · 19% left', '91% used · 9% left', '100% used · 0% left']);
    expect(rows.map((b) => b.short)).toEqual(['100% left', '88% left', '55% left', '19% left', '9% left', '0% left']);
  });

  it('Low starts at the same line as the warn threshold everywhere else', () => {
    expect(LIMIT_VIEW.bar.lowLeftPercent).toBe(ACCOUNTS.usage.percent - ACCOUNTS.usage.warnAtPercent);
    expect(limitBar({ percent: 80 }).state).toBe('near');
    expect(limitBar({ percent: 79 }).state).toBe('ok');
  });

  it('exactly one state word per row: Low says "Running low"; Reached says only "Limit reached" (never "Near" beside it)', () => {
    expect(limitBar({ percent: 91 })).toMatchObject({ word: 'Running low', figure: '91% used · 9% left', short: '9% left', used: 91, left: 9 });
    const out = limitBar({ percent: 100, reached: true });
    expect(out).toMatchObject({ state: 'reached', used: 100, left: 0, figure: 'Limit reached', word: undefined });
    expect([out.figure, out.word].filter(Boolean).join(' ')).not.toMatch(/near|low/i);
    expect(limitBar({ percent: 30 }).word).toBeUndefined();
  });

  it('a full reading with no verdict LOOKS reached (red, full) but keeps "100% used · 0% left": only the verdict says "Limit reached"', () => {
    expect(limitBar({ percent: 100 })).toMatchObject({ state: 'reached', used: 100, left: 0, figure: '100% used · 0% left', short: '0% left', word: undefined });
  });

  it('Not reported draws no bar (used undefined), never an empty one that reads as 0', () => {
    expect(limitBar({})).toMatchObject({ state: 'unknown', used: undefined, left: undefined, figure: 'Not reported', pace: undefined });
  });

  it('an old reading is never painted Low; the verdict alone is Reached at any share', () => {
    expect(limitBar({ percent: 95, stale: true }).state).toBe('ok');
    expect(limitBar({ percent: 40, reached: true })).toMatchObject({ state: 'reached', used: 100, left: 0 });
  });

  it('the even-pace mark sits where the fill would end at an even pace (used = elapsed) and says so', () => {
    const b = limitBar({ percent: 91, evenPace: 70 });
    expect(b.pace?.used).toBe(70);
    expect(b.pace?.label).toMatch(/70% would be used/);
  });

  it('same account, same fill and state, whichever view draws it (Details reads the view, Activity the raw percent)', () => {
    const v = limitView(dubmate, NOW).tightest!;
    expect(limitBarOf(v)).toMatchObject(limitBar({ percent: 81 }));
    const spent = limitView({ accountId: 'a', updatedAt: NOW, windows: [{ id: 'seven_day', percent: 100, resetsAt: at(3, 30, 27) }] }, NOW).tightest!;
    // A full reading with no verdict LOOKS reached (red, full) but never claims a refusal: "100% used · 0% left", and the chat is not blocked.
    expect(spent).toMatchObject({ state: 'reached', reached: false });
    expect(limitBarOf(spent)).toMatchObject({ state: 'reached', used: 100, left: 0, figure: '100% used · 0% left', word: undefined });
  });
});

describe('the context meter fills up and has its own steps', () => {
  it('ink, then amber from the near line, then red from the full line, with its own words', () => {
    expect(contextLevel(40).level).toBe('ok');
    expect(contextLevel(90)).toMatchObject({ level: 'near', word: CONTEXT_METER.copy.near });
    expect(contextLevel(82).level).toBe('near');
    expect(contextLevel(97)).toMatchObject({ level: 'full', word: CONTEXT_METER.copy.full });
    expect(contextLevel(undefined).level).toBe('unknown');
    // Never the plan-limit words.
    expect(`${CONTEXT_METER.copy.near} ${CONTEXT_METER.copy.full}`).not.toMatch(/limit|left|low/i);
  });

  it('AGENT_ACTIVITY follows CONTEXT_METER', async () => {
    const { AGENT_ACTIVITY } = await import('../src/config.js');
    expect(AGENT_ACTIVITY.contextWarnPercent).toBe(CONTEXT_METER.nearPercent);
    expect(AGENT_ACTIVITY.contextAlertPercent).toBe(CONTEXT_METER.fullPercent);
  });
});
