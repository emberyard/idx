import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SPEND_ALERTS } from '@idx/protocol/config-spend';
import type { LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { SpendBanner } from './SpendBanner';

const lab = (state: LabRow['state']): LabRow => ({ id: SPEND_ALERTS.labId, name: 'Spend alerts', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state, projects: [], cap: null });
const setLab = (state: LabRow['state']) => useLabsStore.setState({ snapshot: { features: [lab(state)] }, load: 'ready' });
beforeEach(() => localStorage.clear());
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });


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
  it('is quiet under the line and on a plan account; a stored Off still warns', async () => {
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
    await waitFor(() => expect(screen.getByTestId('spend-banner')).toBeInTheDocument());
  });
});
