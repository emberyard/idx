import { USAGE_STRIP } from '#config';
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { UsageStrip } from './UsageStrip';
import { evenPacePercent, paceOf, stripAccounts } from './stripModel';

const HOUR = 3_600_000;
const NOW = Date.now();
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'key', label: 'API key', kind: 'claude-api-key', metered: true }),
];
const usage = (id: string, five: number | undefined, week: number | undefined, fiveLeftH = 2): AccountUsage => ({
  accountId: id, updatedAt: NOW - 5 * 60_000,
  windows: [
    { id: 'five_hour', ...(five !== undefined ? { percent: five } : {}), resetsAt: NOW + fiveLeftH * HOUR },
    { id: 'seven_day', ...(week !== undefined ? { percent: week } : {}), resetsAt: NOW + 3 * 24 * HOUR },
  ],
});
beforeEach(() => usePrefs.setState(sanitizePrefs({})));
afterEach(() => useAccountMeta.setState({ details: {}, usage: {}, loaded: false }));

describe('IDX-626: even pace', () => {
  it('is the share of the window already gone: 2 h left of 5 h = 60%; 3 days left of 7 = 57%', () => {
    expect(evenPacePercent('five_hour', NOW + 2 * HOUR, NOW)).toBe(60);
    expect(evenPacePercent('seven_day', NOW + 3 * 24 * HOUR, NOW)).toBe(57);
  });
  it('is unknown (no mark) for a window with no known length, no reset time, a past reset, or a reset further out than the window is long', () => {
    expect(evenPacePercent('overage', NOW + HOUR, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', undefined, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', NOW - 1, NOW)).toBeUndefined();
    expect(evenPacePercent('five_hour', NOW + 6 * HOUR, NOW)).toBeUndefined();
  });
  it('ahead / under / on pace with a tolerance; unknown when either side is missing (never 0)', () => {
    expect(paceOf(80, 60)).toEqual({ pace: 'ahead', gap: 20 });
    expect(paceOf(30, 60)).toEqual({ pace: 'under', gap: -30 });
    expect(paceOf(62, 60).pace).toBe('on');
    expect(paceOf(undefined, 60)).toEqual({ pace: 'unknown', gap: undefined });
    expect(paceOf(50, undefined).pace).toBe('unknown');
  });
});

describe('IDX-626: stripAccounts', () => {
  it('lists reporting accounts first, fullest window first; a CLI with no plan windows is kept as not reported; an account never heard from is left out', () => {
    const rows = stripAccounts(profiles, { personal: usage('personal', 40, 70), work: usage('work', 90, 10) }, { gemini: { plan: 'x' } as never }, NOW);
    expect(rows.map((r) => r.id)).toEqual(['personal', 'work', 'gemini']);
    expect(rows[0]!.windows.map((w) => w.id)).toEqual(['seven_day', 'five_hour']);
    expect(rows[2]).toMatchObject({ reported: false, planWindows: false, windows: [], cli: 'Gemini' });
  });
  it('an unreported percentage stays undefined, never 0', () => {
    const [row] = stripAccounts(profiles, { personal: { ...usage('personal', undefined, undefined), windows: [{ id: 'five_hour', status: 'rejected', resetsAt: NOW + HOUR }] } }, {}, NOW);
    expect(row!.windows[0]!.percent).toBeUndefined();
    expect(row!.windows[0]!.reached).toBe(true);
  });
});

describe('IDX-626: the usage strip', () => {
  const seed = () => useAccountMeta.setState({ usage: { personal: usage('personal', 42, 61), work: usage('work', 90, 10) }, details: { gemini: { plan: 'Google' } as never } });
  it('sits in the sidebar footer by default: each account, its window, percent, reset time and an even-pace tick', () => {
    seed();
    renderWithIdx(<UsageStrip place="sidebar" />, { state: { profiles } });
    const strip = screen.getByTestId('usage-strip');
    const personal = within(strip).getByText('Personal').closest('[data-strip-account]') as HTMLElement;
    expect(personal).toHaveTextContent('Weekly');
    expect(personal).toHaveTextContent('61%');
    expect(within(personal).getByTestId('strip-reset')).toBeTruthy();
    expect(within(personal).getByTestId('even-pace')).toHaveAttribute('data-pace', '57');
    expect(within(personal).getByRole('meter')).toHaveAttribute('aria-valuenow', '61');
    expect(strip).not.toHaveTextContent('Gemini'); // not reporting: only in the popover
  });
  it('the top bar copy shows only when the person chose the top bar, and vice versa; Off hides both', () => {
    seed();
    renderWithIdx(<><UsageStrip place="sidebar" /><UsageStrip place="topbar" /></>, { state: { profiles } });
    expect(screen.getAllByTestId('usage-strip').map((e) => e.getAttribute('data-place'))).toEqual(['sidebar']);
    act(() => usePrefs.getState().update({ usageStrip: 'topbar' }));
    expect(screen.getAllByTestId('usage-strip').map((e) => e.getAttribute('data-place'))).toEqual(['topbar']);
    act(() => usePrefs.getState().update({ usageStrip: 'off' }));
    expect(screen.queryByTestId('usage-strip')).toBeNull();
    act(() => usePrefs.getState().update({ usageStrip: USAGE_STRIP.default }));
    expect(screen.getAllByTestId('usage-strip')).toHaveLength(1);
  });
  it('the popover lists every account and window with the reset time, the pace words and "Not reported by <CLI>"; never 0 for a missing figure', async () => {
    useAccountMeta.setState({ usage: { personal: usage('personal', 42, undefined) }, details: { gemini: { plan: 'Google' } as never } });
    const { user } = renderWithIdx(<UsageStrip place="sidebar" />, { state: { profiles } });
    await user.click(screen.getByRole('button', { name: /^Usage:/ }));
    const panel = await screen.findByTestId('usage-strip-panel');
    const personal = within(panel).getByText('Personal').closest('section') as HTMLElement;
    expect(within(personal).getByRole('meter', { name: 'Current session usage' })).toHaveAttribute('aria-valuenow', '42');
    expect(within(personal).queryByRole('meter', { name: 'This week usage' })).toBeNull(); // a window with no figure is not listed, never drawn at 0
    expect(personal).not.toHaveTextContent('0% used');
    expect(personal).toHaveTextContent(/42% used/);
    expect(personal).toHaveTextContent(/under an even pace/);
    expect(personal).toHaveTextContent(/Resets/);
    expect(within(panel).getByTestId('strip-not-reported')).toHaveTextContent('Not reported by Gemini');
    expect(panel).toHaveTextContent('not live');
  });
  it('before any report it says so plainly instead of vanishing (an account the CLI has told us about, no usage)', () => {
    useAccountMeta.setState({ details: { personal: { plan: 'Max' } as never } });
    renderWithIdx(<UsageStrip place="sidebar" />, { state: { profiles } });
    expect(screen.getByTestId('usage-strip')).toHaveTextContent('Usage not reported yet');
  });
  it('renders nothing with no account heard from at all', () => {
    renderWithIdx(<UsageStrip place="sidebar" />, { state: { profiles } });
    expect(screen.queryByTestId('usage-strip')).toBeNull();
  });
});
