import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { limitView, limitWindowShort } from '@idx/protocol/limit-view';
import { limitChip, limitsRow } from '@idx/protocol/limit-table';
import { describe, expect, it } from 'vitest';
import { stripFigures } from './figureModel';

/** ticket 1754: one convention (what is LEFT), every figure names its window, the reset is a clock day and the countdown is the hover. */
const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const usage = (windows: { id: string; percent: number; resetsAt?: number }[]) => ({ accountId: 'a', updatedAt: NOW, windows: windows.map((w) => ({ ...w, at: NOW })) }) as never;

describe('ticket 1754: usage words', () => {
  it('a weekly window at 99% used reads "Week 1% left" in the footer figure and the box chip, never "used"', () => {
    const resetsAt = NOW + 36 * 3_600_000;
    const view = limitView(usage([{ id: 'seven_day', percent: 99, resetsAt }]), NOW);
    const row = limitsRow('Dubmate', view, NOW);
    expect(row).toMatchObject({ left: 1, windowShort: 'Week' });
    expect(limitChip(row)!.text).toMatch(/^Week 1% left · resets .+ \d\d:\d\d$/);
    const w = view.windows[0]!;
    const figs = stripFigures({ cliName: 'Claude', contextPct: null, contextReports: false, started: true, reached: false, perToken: false,
      plan: undefined, week: { id: w.id, short: w.short, left: w.left!, resetIn: '1d 12h', resetDate: row.resetDate } });
    const week = figs.find((f) => f.id === 'week')!;
    expect(week.text).toMatch(/^Week 1% left · resets /);
    expect(week.hover).toMatch(/^Week: 1% left, resets .+ \(in 1d 12h\)$/);
    for (const f of figs.filter((x) => x.known)) expect(f.text + f.hover).not.toMatch(/\bused\b|99%/);
  });

  it('the footer and the account menu say the same thing for the same window (both left, both named)', () => {
    const view = limitView(usage([{ id: 'five_hour', percent: 30, resetsAt: NOW + 3_600_000 }, { id: 'seven_day', percent: 10, resetsAt: NOW + 5 * 86_400_000 }]), NOW);
    const row = limitsRow('Main', view, NOW);
    const chip = limitChip(row)!.text;
    const fig = stripFigures({ cliName: 'Claude', contextPct: null, contextReports: false, started: true, reached: false, perToken: false,
      plan: { left: row.left!, resetIn: row.resetIn, resetDate: row.resetDate, windowShort: row.windowShort!, windowId: row.windowId, low: false, reached: false }, week: undefined }).find((f) => f.id === 'plan')!;
    expect(fig.text).toBe(chip);
    expect(row.windowShort).toBe('5-hour');
  });

  it('the plan figure is not repeated as the week when the weekly window is the tightest', () => {
    const view = limitView(usage([{ id: 'seven_day', percent: 99, resetsAt: NOW + 86_400_000 }]), NOW);
    const row = limitsRow('Main', view, NOW);
    const w = view.windows[0]!;
    const figs = stripFigures({ cliName: 'Claude', contextPct: null, contextReports: false, started: true, reached: false, perToken: false,
      plan: { left: row.left!, resetIn: row.resetIn, resetDate: row.resetDate, windowShort: row.windowShort!, windowId: row.windowId, low: true, reached: false },
      week: { id: w.id, short: w.short, left: w.left!, resetIn: row.resetIn, resetDate: row.resetDate } });
    expect(figs.map((f) => f.id)).toEqual(['context', 'plan']);
  });

  it('window names: 5-hour, Week, a model week, and an unknown window says its raw id', () => {
    expect(limitWindowShort('five_hour')).toBe('5-hour');
    expect(limitWindowShort('seven_day')).toBe('Week');
    expect(limitWindowShort('seven_day_opus')).toBe('Week · Opus');
    expect(limitWindowShort('mystery_window_x')).toBe('mystery_window_x');
    expect(COMPOSER_PICKERS.figures.plan('Week', 1, 'Thu 03:10')).toBe('Week 1% left · resets Thu 03:10');
  });
});
