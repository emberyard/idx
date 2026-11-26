import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountUsage } from '../host/rpc';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { asOfText, useAccountMeta, usageGlance } from './meta';
import { PlanUsageChip } from './PlanUsageChip';

const FUTURE = Date.now() + 3 * 3_600_000;
const REPORTED = new Date(2026, 9, 15, 9, 12).getTime();
const usage = (five: number, week: number, extra: Partial<AccountUsage> = {}): AccountUsage => ({
  accountId: 'personal', current: 'five_hour', updatedAt: REPORTED,
  windows: [{ id: 'five_hour', percent: five, resetsAt: FUTURE }, { id: 'seven_day', percent: week, resetsAt: FUTURE + 86_400_000 }], ...extra,
});
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'key', label: 'API key', kind: 'claude-api-key', metered: true }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
];
afterEach(() => useAccountMeta.setState({ details: {}, usage: {}, loaded: false }));

describe('ticket 198: the plan usage chip in the composer', () => {
  it('IDX-632: is hidden while every window is healthy, shown once one is approaching', () => {
    useAccountMeta.setState({ usage: { personal: usage(42, 61) } });
    renderWithIdx(<PlanUsageChip profileId="personal" />, { state: { profiles } });
    expect(screen.queryByTestId('plan-usage')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: usage(42, 88) } }));
    expect(screen.getByTestId('plan-usage')).toHaveAttribute('data-tone', 'approaching');
    // neutral, never amber (attention rule); red only once reached
    expect(screen.getByTestId('plan-usage').className).not.toMatch(/warning|error/);
  });

  it('the panel lists every window, reset time and when it was last reported', async () => {
    useAccountMeta.setState({ usage: { personal: usage(42, 88) } });
    const { user } = renderWithIdx(<PlanUsageChip profileId="personal" />, { state: { profiles } });
    const chip = screen.getByTestId('plan-usage');
    expect(chip).toHaveTextContent('Weekly 12% left');
    expect(chip).toHaveAttribute('data-tone', 'approaching');
    await user.click(chip);
    const panel = await screen.findByTestId('plan-usage-panel');
    expect(within(panel).getByRole('meter', { name: '5-hour window usage' })).toHaveAttribute('aria-valuenow', '58');
    expect(within(panel).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('aria-valuenow', '12');
    expect(within(panel).getAllByText(/Resets/)).toHaveLength(2);
    expect(screen.getByTestId('plan-usage-asof')).toHaveTextContent(`As last reported at ${asOfText(REPORTED)}`);
    expect(screen.getByTestId('plan-usage-asof')).toHaveTextContent('not live');
  });

  it('approaching: neutral with plain wording; reached: red, and says so even when only a rejected status arrived', () => {
    useAccountMeta.setState({ usage: { personal: usage(88, 20) } });
    renderWithIdx(<PlanUsageChip profileId="personal" />, { state: { profiles } });
    expect(screen.getByTestId('plan-usage')).toHaveAttribute('data-tone', 'approaching');
    expect(screen.getByTestId('plan-usage')).toHaveAccessibleName(/12% left of the 5-hour limit · resets/);
    act(() => useAccountMeta.setState({ usage: { personal: usage(0, 20, { windows: [{ id: 'five_hour', status: 'rejected', resetsAt: FUTURE }] }) } }));
    expect(screen.getByTestId('plan-usage')).toHaveAttribute('data-tone', 'reached');
    expect(screen.getByTestId('plan-usage')).toHaveTextContent('5-hour limit reached');
  });

  it('is absent when nothing was reported, when a window has reset, and for accounts with no plan limit', () => {
    renderWithIdx(<PlanUsageChip profileId="personal" />, { state: { profiles } });
    expect(screen.queryByTestId('plan-usage')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: usage(50, 50, { windows: [{ id: 'five_hour', percent: 50, resetsAt: Date.now() - 1000 }] }) } }));
    expect(screen.queryByTestId('plan-usage')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { key: { ...usage(90, 90), accountId: 'key' }, gemini: { ...usage(90, 90), accountId: 'gemini' } } }));
    for (const id of ['key', 'gemini']) {
      const r = renderWithIdx(<PlanUsageChip profileId={id} />, { state: { profiles } });
      expect(r.container.querySelector('[data-testid="plan-usage"]')).toBeNull();
      r.unmount();
    }
  });

  it('usageGlance ranks a reached window above a fuller one and drops windows past their reset', () => {
    const g = usageGlance({ accountId: 'a', updatedAt: 1, windows: [
      { id: 'five_hour', percent: 10, status: 'rejected', resetsAt: FUTURE }, { id: 'seven_day', percent: 70, resetsAt: FUTURE }, { id: 'seven_day_opus', percent: 99, resetsAt: 5 },
    ] }, Date.now())!;
    expect(g.tone).toBe('reached');
    expect(g.top.id).toBe('five_hour');
    expect(g.windows.map((w) => w.id)).toEqual(['five_hour', 'seven_day']);
  });
});
