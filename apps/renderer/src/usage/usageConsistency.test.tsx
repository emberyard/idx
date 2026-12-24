import { ACCOUNTS } from '#config';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { resetUsageAnnouncements, useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { UsageBar } from './UsageBar';

const HOUR = 3_600_000;
const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
const reading = (percent: number, updatedAt: number): AccountUsage => ({
  accountId: 'personal', updatedAt,
  windows: [{ id: 'seven_day', percent, status: percent >= ACCOUNTS.usage.warnAtPercent ? 'allowed_warning' : 'allowed', resetsAt: Date.now() + 13 * HOUR + 8 * 60_000 }],
});

afterEach(() => {
  resetUsageAnnouncements();
  useAccountMeta.setState({ details: {}, usage: {}, loaded: false });
  useLabsStore.setState({ snapshot: null, load: 'loading' });
});

describe('IDX-754: one usage number', () => {


  it('a reading older than the config window says as of the clock', () => {
    const old = Date.now() - ACCOUNTS.usage.staleAfterMs - 60_000;
    useAccountMeta.setState({ usage: { personal: reading(96, old) } });
    renderWithIdx(<UsageBar />, { state: { profiles } });
    expect(screen.getByTestId('thin-usage-bar').textContent).toContain('4% left');
    expect(screen.getByTestId('usage-as-of').textContent).toMatch(/as of /);
  });
});
