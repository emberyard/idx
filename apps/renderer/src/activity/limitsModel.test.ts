import { describe, expect, it } from 'vitest';
import type { StripAccount, StripWindow } from '../usage/stripModel';
import { USAGE_SAMPLES } from '#config';
import { accountState, clockText, leftText, limitCards, noLimitSentence, orderCards, windowState, worstHeadline, type LimitCard } from './limitsModel';

const HOUR = 3_600_000;
const NOW = new Date(2026, 10, 5, 12, 0).getTime(); // Thursday 5 Nov 2026, noon
const win = (o: Partial<StripWindow> = {}): StripWindow => ({ id: 'seven_day', role: 'weekly', label: 'This week', short: 'Weekly', tooltip: 'seven_day', percent: 10, resetsAt: NOW + 5 * HOUR, evenPace: undefined, pace: 'unknown', paceGap: undefined, reached: false, ...o });
const acct = (id: string, windows: StripWindow[]): StripAccount => ({ id, label: id, cli: 'Claude', reported: windows.length > 0, planWindows: true, windows, asOf: NOW, check: undefined });
const card = (a: StripAccount, kind: LimitCard['kind'] = 'plan'): LimitCard => ({ account: a, profile: undefined, kind, state: accountState(a), headline: a.windows[0]?.percent, failure: undefined });

describe('limits model (ticket 1165)', () => {
  it('a window is ok under 80, near from 80, reached on the CLI\'s verdict or a full meter; 95 is still only near', () => {
    expect([79, 80, 95, 99].map((percent) => windowState(win({ percent })))).toEqual(['ok', 'near', 'near', 'near']);
    expect(windowState(win({ percent: 100 }))).toBe('reached');
    expect(windowState(win({ percent: 40, reached: true }))).toBe('reached');
    expect(windowState(win({ percent: undefined }))).toBe('ok');
  });
  it('a credit pot never flags the account', () => {
    expect(accountState(acct('a', [win({ percent: 10 }), win({ id: 'x', role: 'cloud', percent: 98 })]))).toBe('ok');
  });
  it('cards: reached first, then the highest percent, ties keep their order, metered after plan accounts', () => {
    const a = card(acct('a', [win({ percent: 40 })]));
    const b = card(acct('b', [win({ percent: 91 })]));
    const c = card(acct('c', [win({ percent: 100, reached: true })]));
    const d = card(acct('d', [win({ percent: 40 })]));
    const m = { ...card(acct('m', [])), kind: 'metered' as const };
    expect(orderCards([a, m, b, d, c]).map((x) => x.account.id)).toEqual(['c', 'b', 'a', 'd', 'm']);
  });
  it('the worst headline is the reached one, else the fullest at or over 80; nothing below 80', () => {
    expect(worstHeadline([acct('a', [win({ percent: 79 })])])).toBeUndefined();
    expect(worstHeadline([acct('a', [win({ percent: 85 })]), acct('b', [win({ percent: 91 })])])?.account.id).toBe('b');
    expect(worstHeadline([acct('a', [win({ percent: 91 })]), acct('b', [win({ percent: 100, reached: true })])])?.state).toBe('reached');
  });
  it('time left reads like 14m, 1h 05m, 2d 4h', () => {
    expect([14 * 60_000, HOUR + 5 * 60_000, 2 * 24 * HOUR + 4 * HOUR, 0, -5].map(leftText)).toEqual(['14m', '1h 05m', '2d 4h', '0m', '0m']);
  });
  it('the clock time is local: Today, Tomorrow, a weekday inside a week, a date beyond it', () => {
    expect(clockText(NOW + 2 * HOUR, NOW)).toBe('Today 14:00');
    expect(clockText(new Date(2026, 10, 6, 9, 0).getTime(), NOW)).toBe('Tomorrow 09:00');
    expect(clockText(new Date(2026, 10, 9, 9, 0).getTime(), NOW)).toBe('Mon 09:00');
    expect(clockText(new Date(2026, 10, 20, 9, 5).getTime(), NOW)).toBe('Fri 20 Nov 09:05');
  });
});

describe('a failed check explains itself in plain words', () => {
  const failing = (failure: { kind: string; message: string } | undefined) => ({ id: 'a', label: 'Personal Claude', cli: 'Claude', reported: false, planWindows: true, windows: [], check: { ok: false, ...(failure ? { failure } : {}) } }) as unknown as StripAccount;
  it('the hover comes from the shared words by kind, never the raw message', () => {
    const raw = 'spawn ENOENT /usr/local/bin/claude exit 1';
    const c = limitCards([failing({ kind: 'timeout', message: raw })], []).cards[0]!;
    expect(c.kind).toBe('failed');
    expect(c.failure).toBe(USAGE_SAMPLES.copy.failure.timeout);
    expect(c.failure).not.toContain('ENOENT');
  });
  it('an unknown kind or none falls back to the general sentence', () => {
    expect(limitCards([failing({ kind: 'weird', message: 'x' })], []).cards[0]!.failure).toBe(USAGE_SAMPLES.copy.failure.failed);
    expect(limitCards([failing(undefined)], []).cards[0]!.failure).toBe(USAGE_SAMPLES.copy.failure.failed);
  });
});

describe('IDX-1593: the agents with no plan window are named in one sentence', () => {
  it('one name and several names each read as a sentence, never a bare list', () => {
    expect(noLimitSentence(['Gemini'])).toBe('Gemini does not report plan limits.');
    expect(noLimitSentence(['Gemini', 'OpenCode', 'Grok'])).toBe('Gemini, OpenCode and Grok do not report plan limits.');
  });
});
