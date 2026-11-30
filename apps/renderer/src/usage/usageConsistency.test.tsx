import { ACCOUNTS, USAGE_BAR } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlanUsageChip } from '../accounts/PlanUsageChip';
import { resetUsageAnnouncements, useAccountMeta } from '../accounts/meta';
import { UsageWarning } from '../accounts/UsageWarning';
import type { AccountUsage } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { UsageBar } from './UsageBar';
import { UsageStrip } from './UsageStrip';

const HOUR = 3_600_000;
const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
const session = makeSession({ id: 's1', profileId: 'personal' });
const reading = (percent: number, updatedAt: number): AccountUsage => ({
  accountId: 'personal', updatedAt,
  windows: [{ id: 'seven_day', percent, status: percent >= ACCOUNTS.usage.warnAtPercent ? 'allowed_warning' : 'allowed', resetsAt: Date.now() + 13 * HOUR + 8 * 60_000 }],
});
const lab = (id: string, state: LabRow['state']): LabRow => ({ id, name: id, what: 'w', writes: 'w', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null });

afterEach(() => {
  resetUsageAnnouncements();
  useAccountMeta.setState({ details: {}, usage: {}, loaded: false });
  useLabsStore.setState({ snapshot: null, load: 'loading' });
});

describe('IDX-754: one usage number', () => {
  it('the strip, the bar, the approaching line and the chip all show the account reading', () => {
    resetUsageAnnouncements();
    const now = Date.now();
    useAccountMeta.setState({ usage: { personal: reading(70, now) } });
    useLabsStore.setState({ snapshot: { features: [lab(USAGE_BAR.labId, 'on')] }, load: 'ready' });
    const view = renderWithIdx(
      <><UsageStrip place="sidebar" /><UsageBar /><UsageWarning profileId="personal" sessionId="s1" /><PlanUsageChip profileId="personal" sessionId="s1" /></>,
      { state: { profiles, sessions: { s1: session } } },
    );
    act(() => useAccountMeta.setState({ usage: { personal: reading(96, now) } }));
    const text = view.container.textContent ?? '';
    expect(text).toContain('4% left');
    expect(text).not.toContain('7% left');
    expect(screen.getByTestId('thin-usage-bar').textContent).toContain('4% left');
    expect(screen.getByTestId('usage-warning').textContent).toContain('Personal: Weekly 4% left');
    expect(screen.getByTestId('usage-warning').textContent).toContain('At this pace it runs out');
    expect(screen.getByTestId('plan-usage').textContent).toContain('4% left');
    expect(screen.queryByTestId('usage-strip')).toBeNull();
    // A snapshot that says the bar is off does not bring the strip back.
    view.unmount();
    resetUsageAnnouncements();
    useAccountMeta.setState({ usage: { personal: reading(70, now) } });
    useLabsStore.setState({ snapshot: { features: [lab(USAGE_BAR.labId, 'off')] }, load: 'ready' });
    renderWithIdx(<><UsageStrip place="sidebar" /><UsageBar /></>, { state: { profiles, sessions: { s1: session } } });
    act(() => useAccountMeta.setState({ usage: { personal: reading(96, now) } }));
    expect(screen.getByTestId('thin-usage-bar').textContent).toContain('4% left');
    expect(screen.queryByTestId('usage-strip')).toBeNull();
  });

  it('the approaching line waits for a crossing in this chat, then leaves after the person sends', () => {
    resetUsageAnnouncements();
    const now = Date.now();
    useAccountMeta.setState({ usage: { personal: reading(96, now) } });
    const open = renderWithIdx(<UsageWarning profileId="personal" sessionId="s1" />, { state: { profiles, sessions: { s1: session }, messages: { s1: [] } } });
    expect(screen.queryByTestId('usage-warning')).toBeNull();
    open.unmount();
    resetUsageAnnouncements();
    useAccountMeta.setState({ usage: { personal: reading(70, now) } });
    const { store } = renderWithIdx(<UsageWarning profileId="personal" sessionId="s1" />, { state: { profiles, sessions: { s1: session }, messages: { s1: [] } } });
    expect(screen.queryByTestId('usage-warning')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: reading(96, now) } }));
    expect(screen.getByTestId('usage-warning').textContent).toContain('Personal: Weekly 4% left');
    expect(screen.getByTestId('usage-warning').textContent).toContain('At this pace it runs out');
    act(() => store.setState({ messages: { s1: [makeMessage({ id: 'u', sessionId: 's1', role: 'user', ts: Date.now() + 5_000, parts: [textPart('go on')] })] } }));
    expect(screen.queryByTestId('usage-warning')).toBeNull();
  });

  it('a reading older than the config window says as of the clock', () => {
    const old = Date.now() - ACCOUNTS.usage.staleAfterMs - 60_000;
    useAccountMeta.setState({ usage: { personal: reading(96, old) } });
    renderWithIdx(<UsageBar />, { state: { profiles } });
    expect(screen.getByTestId('thin-usage-bar').textContent).toContain('4% left');
    expect(screen.getByTestId('usage-as-of').textContent).toMatch(/as of /);
  });
});
