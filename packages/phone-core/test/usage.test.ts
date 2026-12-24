import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { AccountUsage, Profile } from '@idx/protocol/schemas';
import { chatLimitGauge, chatLimitView, chatLimitWindows, freshReadAccount, usageGlance, usageTopLine, usageView } from '../src/usage.ts';

const NOW = new Date(2026, 10, 26, 18, 47).getTime();
const acct = (label: string, windows: Array<{ id: string; percent?: number; resetsAt?: number; status?: 'allowed' | 'allowed_warning' | 'rejected' }>, reportedAt?: number) => ({ label, provider: 'claude', windows, ...(reportedAt !== undefined ? { reportedAt } : {}) });
const profile = (id: string, label: string): Profile => ({ id, label, provider: 'claude', kind: 'claude' } as unknown as Profile);

describe('usageView (IDX-747 P6, IDX-1529: through the desktop limit view)', () => {
  it('is empty while the Lab is off or the Mac is older', () => {
    expect(usageView(null, NOW)).toEqual([]);
    expect(usageView({ enabled: false, accounts: [acct('A', [{ id: 'seven_day', percent: 50 }])] }, NOW)).toEqual([]);
  });

  it('never turns a missing figure into 0%: a window with no figure is not a meter, and the account reads unknown', () => {
    const [a] = usageView({ enabled: true, accounts: [acct('Personal', [{ id: 'seven_day' }], NOW)] }, NOW);
    expect(a).toMatchObject({ state: 'unknown', windows: [] });
    expect(usageView({ enabled: true, accounts: [acct('Work', [])] }, NOW)[0]).toMatchObject({ state: 'unknown', windows: [], reportedAt: null });
  });

  it('"limited" on a standing rejected verdict or a reading of a full window (the desktop bar rule, IDX-1534); a chat is still blocked only by the verdict', () => {
    const v = usageView({ enabled: true, accounts: [
      acct('Full', [{ id: 'seven_day', percent: 100 }], NOW),
      acct('Out', [{ id: 'seven_day', percent: 40, status: 'rejected', resetsAt: NOW + 3_600_000 }], NOW),
    ] }, NOW);
    expect(v.map((a) => [a.label, a.state])).toEqual([['Full', 'limited'], ['Out', 'limited']]);
    expect(v.flatMap((a) => a.windows.map((w) => [w.bar.state, w.bar.left, w.bar.figure, w.bar.word]))).toEqual([['reached', 0, '100% used · 0% left', undefined], ['reached', 0, 'Limit reached', undefined]]); // only the verdict says "Limit reached"
  });

  it('a window past its reset shows nothing; the hidden overage windows never show', () => {
    const [a] = usageView({ enabled: true, accounts: [acct('A', [
      { id: 'five_hour', percent: 90, resetsAt: NOW - 1 }, { id: 'seven_day', percent: 81, resetsAt: NOW + 86_400_000 },
      { id: 'seven_day_overage_included', percent: 13 }, { id: 'overage', percent: 5 },
    ], NOW)] }, NOW);
    expect(a!.windows.map((w) => w.id)).toEqual(['seven_day']);
  });

  it('names windows as the desktop does and uses its one reset form', () => {
    const [a] = usageView({ enabled: true, accounts: [acct('A', [{ id: 'seven_day', percent: 81, resetsAt: NOW + 45 * 60_000 }, { id: 'five_hour', percent: 12 }], NOW)] }, NOW);
    expect(a!.windows.map((w) => w.label)).toEqual(['5-hour window', 'This week']);
    expect(a!.windows[1]!.reset).toBe('Resets in 45 min');
  });

  it('with the full reading, an old window says its own age even when another window is fresh', () => {
    const u = { enabled: true, accounts: [acct('Personal', [{ id: 'seven_day', percent: 81 }, { id: 'five_hour', percent: 12 }], NOW)] };
    // A reading with no reset time that is this old says nothing (ticket 1864), so these carry one.
    const full: AccountUsage[] = [{ accountId: 'p1', updatedAt: NOW, windows: [{ id: 'seven_day', percent: 81, at: NOW - 40 * 60_000, resetsAt: NOW + 86_400_000 }, { id: 'five_hour', percent: 12, at: NOW }] }];
    const [a] = usageView(u, NOW, { profiles: [profile('p1', 'Personal')], usage: full });
    expect(a!.windows.find((w) => w.id === 'seven_day')!.age).toBe('as of 40 min ago');
    expect(a!.windows.find((w) => w.id === 'five_hour')!.age).toBeNull();
  });

  it('glance and the Settings line name the fullest reported window and stay quiet when nothing was reported', () => {
    expect(usageGlance(null, NOW)).toBeNull();
    expect(usageGlance({ enabled: true, accounts: [acct('Grok', [{ id: 'five_hour' }])] }, NOW)).toBeNull();
    const u = { enabled: true, accounts: [acct('Claude', [{ id: 'five_hour', percent: 42 }, { id: 'seven_day', percent: 18 }], NOW), acct('Work', [{ id: 'seven_day', percent: 63 }], NOW)] };
    expect(usageGlance(u, NOW)).toBe(PHONE_REMOTE.v2.usage.glance('Work · This week', '37% left'));
    expect(usageTopLine(u, NOW)).toBe('37% left · This week');
  });
});

describe('chatLimitView (IDX-1529: a chat shows its OWN account and model)', () => {
  const usage: AccountUsage[] = [
    { accountId: 'p1', updatedAt: NOW, windows: [{ id: 'seven_day', percent: 95, at: NOW }, { id: 'five_hour', percent: 20, at: NOW }] },
    { accountId: 'p2', updatedAt: NOW, windows: [{ id: 'seven_day', percent: 10, at: NOW }, { id: 'five_hour', percent: 30, at: NOW }, { id: 'seven_day_opus', percent: 99, at: NOW }] },
  ];

  it('reads the chat\'s own account, never the first account of its CLI', () => {
    const v = chatLimitView({ profileId: 'p2', model: 'claude-sonnet-5' }, usage, NOW);
    expect(v!.tightest!.id).toBe('five_hour');
    expect(v!.tightest!.used).toBe(30);
  });

  it('a model\'s weekly window shows only on chats of that model', () => {
    expect(chatLimitView({ profileId: 'p2', model: 'claude-sonnet-5' }, usage, NOW)!.windows.map((w) => w.id)).not.toContain('seven_day_opus');
    expect(chatLimitView({ profileId: 'p2', model: 'claude-opus-5' }, usage, NOW)!.tightest!.id).toBe('seven_day_opus');
  });

  it('lists the binding window first, then the rest', () => {
    expect(chatLimitWindows(chatLimitView({ profileId: 'p1' }, usage, NOW), 2).map((w) => w.id)).toEqual(['seven_day', 'five_hour']);
    expect(chatLimitWindows(null, 2)).toEqual([]);
  });

  it('the row gauge is the chat\'s own account, only near or at its limit', () => {
    expect(chatLimitGauge({ profileId: 'p1' }, usage, NOW)).toMatchObject({ state: 'near', used: 95, left: 5, figure: '95% used · 5% left', short: '5% left', word: 'Running low', pace: undefined });
    expect(chatLimitGauge({ profileId: 'p2', model: 'claude-sonnet-5' }, usage, NOW)).toBeUndefined();
    expect(chatLimitGauge({ profileId: 'nope' }, usage, NOW)).toBeUndefined();
    expect(chatLimitGauge({ profileId: 'p1' }, null, NOW)).toBeUndefined();
  });

  it('no reading for the account = nothing shown (never 0%)', () => {
    expect(chatLimitView({ profileId: 'p3' }, usage, NOW)).toBeNull();
    expect(chatLimitView({ profileId: null }, usage, NOW)).toBeNull();
  });
});

describe('the bar of every window (IDX-1534)', () => {
  const bars = (percent: number | undefined) => usageView({ enabled: true, accounts: [acct('A', [{ id: 'seven_day', ...(percent === undefined ? {} : { percent }) }], NOW)] }, NOW)[0]!.windows[0]?.bar;
  it('91% used: amber, fill 91, "Running low", figure "91% used · 9% left"; no pace tick on a phone', () => {
    expect(bars(91)).toEqual({ state: 'near', used: 91, left: 9, figure: '91% used · 9% left', short: '9% left', word: 'Running low', pace: undefined });
  });
  it('55% left is calm: ink, no word; 100% left is a full bar', () => {
    expect(bars(45)).toMatchObject({ state: 'ok', used: 45, left: 55, word: undefined });
    expect(bars(0)).toMatchObject({ state: 'ok', used: 0, left: 100 });
  });
  it('every window of an account gets its own bar, the 5-hour and the week', () => {
    const v = usageView({ enabled: true, accounts: [acct('A', [{ id: 'five_hour', percent: 12 }, { id: 'seven_day', percent: 88 }], NOW)] }, NOW)[0]!;
    expect(v.windows.map((w) => w.bar.state)).toEqual(['ok', 'near']);
  });
  it('a reading with no share is not a window: no bar and no 0%', () => {
    expect(bars(undefined)).toBeUndefined();
  });
});

describe('freshReadAccount (IDX-1530: the chat sheet opens)', () => {
  const T = 1_800_000_000_000;
  const claude = { id: 'c1', label: 'Work', provider: 'claude', env: {} } as const;
  const use = (at: number) => [{ accountId: 'c1', updatedAt: at, windows: [{ id: 'seven_day', percent: 40, at }] }] as never;
  it('an old reading of a Claude account asks for one read; a fresh one asks for none', () => {
    expect(freshReadAccount({ profileId: 'c1' }, [claude], use(T - 61_000), true, T)).toBe('c1');
    expect(freshReadAccount({ profileId: 'c1' }, [claude], use(T - 30_000), true, T)).toBeNull();
    expect(freshReadAccount({ profileId: 'c1' }, [claude], [], true, T)).toBe('c1');
  });
  it('never for an agent that is off or missing, another agent, a Mac without the feature, or a chat with no account', () => {
    expect(freshReadAccount({ profileId: 'c1' }, [{ ...claude, off: true }] as never, use(0), true, T)).toBeNull();
    expect(freshReadAccount({ profileId: 'c1' }, [{ ...claude, available: false }] as never, use(0), true, T)).toBeNull();
    expect(freshReadAccount({ profileId: 'g1' }, [{ id: 'g1', label: 'G', provider: 'gemini', env: {} }] as const, use(0), true, T)).toBeNull();
    expect(freshReadAccount({ profileId: 'c1' }, [claude], use(0), false, T)).toBeNull();
    expect(freshReadAccount({}, [claude], use(0), true, T)).toBeNull();
  });
});
