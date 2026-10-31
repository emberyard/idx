import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SPEND_ALERTS } from '@idx/protocol/config-spend';
import type { LabRow } from '@idx/protocol/schemas';
import type { AccountUsage } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { useAccountMeta } from './meta';
import { SpendBanner } from './SpendBanner';
import { UsageWarning } from './UsageWarning';

const lab = (state: LabRow['state']): LabRow => ({ id: SPEND_ALERTS.labId, name: 'Spend alerts', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state, projects: [], cap: null });
const setLab = (state: LabRow['state']) => useLabsStore.setState({ snapshot: { features: [lab(state)] }, load: 'ready' });
beforeEach(() => localStorage.clear());
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const H = 3_600_000;
// 5-hour window, 3 h gone (resets in 2 h), 82% used: runs out ~40 min from now, before the reset.
const usage = (): AccountUsage => ({ accountId: 'personal', current: 'five_hour', status: 'allowed_warning', updatedAt: 1, windows: [{ id: 'five_hour', percent: 82, resetsAt: Date.now() + 2 * H }] });
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });

describe('pace-aware usage line (IDX-747 P5)', () => {
  it('says when the window runs out, before the reset, with the lab on; keeps the old line with it off', () => {
    useAccountMeta.setState({ usage: { personal: usage() } });
    setLab('on');
    const { unmount } = renderWithIdx(<UsageWarning profileId="personal" />, { state: { profiles: [personal] } });
    expect(screen.getByTestId('usage-warning')).toHaveTextContent(/Personal: 5-hour at 82%\. At this pace it runs out ~.+, before the .+ reset\./);
    unmount();
    setLab('off');
    renderWithIdx(<UsageWarning profileId="personal" />, { state: { profiles: [personal] } });
    expect(screen.getByTestId('usage-warning')).toHaveTextContent('Personal has used 82% of its 5-hour limit.');
  });
});

describe('spend banner (IDX-747 P5)', () => {
  const metered = makeProfile({ id: 'key', label: 'API key', kind: 'claude-bedrock' });
  const client = (day: number) => createFakeHost({
    'usage.spend': () => ({ dayUsd: day, monthUsd: day, chatUsd: null }),
    'settings.get': () => ({ sandboxCleanupDays: 0 }),
  });
  it('shows past the default $10 daily line on a metered account and hides for today when dismissed', async () => {
    setLab('on');
    renderWithIdx(<SpendBanner profileId="key" />, { state: { profiles: [metered] }, client: client(15.1) });
    await waitFor(() => expect(screen.getByTestId('spend-banner')).toHaveTextContent('$15.10 spent today on API-key accounts, past your $10 daily alert.'));
    fireEvent.click(screen.getByText(SPEND_ALERTS.copy.banner.dismiss));
    expect(screen.queryByTestId('spend-banner')).toBeNull();
  });
  it('is quiet under the line, on a plan account, and with the lab off', async () => {
    setLab('on');
    const under = renderWithIdx(<SpendBanner profileId="key" />, { state: { profiles: [metered] }, client: client(9) });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('spend-banner')).toBeNull();
    under.unmount();
    const plan = renderWithIdx(<SpendBanner profileId="personal" />, { state: { profiles: [personal] }, client: client(500) });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('spend-banner')).toBeNull();
    plan.unmount();
    setLab('off');
    renderWithIdx(<SpendBanner profileId="key" />, { state: { profiles: [metered] }, client: client(500) });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('spend-banner')).toBeNull();
  });
});
