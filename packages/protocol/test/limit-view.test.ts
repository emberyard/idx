import { describe, expect, it } from 'vitest';
import { LIMIT_VIEW } from '../src/config-limits.js';
import { limitFigureText, limitLeft, limitPercentText, limitResetText, limitSentence, limitUsed, limitView, limitWindowName } from '../src/limit-view.js';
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
    expect(LIMIT_VIEW.direction).toBe('left');
    expect(limitFigureText(v.tightest!)).toBe('19% left');
    // The bar still fills with what is used; only the number and its word follow the one direction.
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
