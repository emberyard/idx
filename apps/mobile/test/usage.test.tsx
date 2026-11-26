import type * as React from 'react';
import { describe, expect, it } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_USAGE } from '@idx/protocol/config';
import { UsageScreen } from '../src/screens/Usage';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

describe('Usage screen', () => {
  it('says Unknown, never 0%, for a window or an account with nothing reported', async () => {
    useApp.setState({ usage: { enabled: true, accounts: [
      { label: 'Personal', provider: 'claude', windows: [{ id: 'seven_day' }] },
      { label: 'Work', provider: 'claude', windows: [] },
      { label: 'Gemini key', provider: 'gemini', windows: [] },
    ] } });
    await render(wrap(<UsageScreen />));
    // IDX-1529: as on the Mac (limit-view), a window with no figure is not listed; the account then says it has nothing reported.
    expect(screen.queryByTestId('usage-window-0-seven_day')).toBeNull();
    expect(screen.getByTestId('usage-unknown-0')).toHaveTextContent(PHONE_USAGE.copy.unknownHint);
    expect(screen.queryByText(/0% left/)).toBeNull();
    expect(screen.getByTestId('usage-unknown-1')).toHaveTextContent(PHONE_USAGE.copy.unknownHint);
    expect(screen.getByTestId('usage-unknown-2')).toHaveTextContent(PHONE_USAGE.copy.notReported);
  });

  it('shows the percent, the reset and the state; the one at its limit comes first', async () => {
    useApp.setState({ usage: { enabled: true, accounts: [
      { label: 'Calm', provider: 'claude', windows: [{ id: 'five_hour', percent: 12 }], reportedAt: Date.now() - 60_000 },
      { label: 'Out', provider: 'claude', windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: Date.now() + 3_600_000 }], reportedAt: Date.now() },
    ] } });
    await render(wrap(<UsageScreen />));
    // Round 2: one verdict per account, with the number that drives it (it sat beside a second "Unknown" before).
    expect(screen.queryByTestId('usage-state-0')).toBeNull();
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/0% left · At the limit/);
    expect(screen.getByTestId('usage-window-1-five_hour')).toHaveTextContent(/^5-hour window88% left/);
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/resets in/i);
    expect(screen.getByTestId('usage-meter-1-five_hour')).toBeTruthy();
  });

  it('IDX-1529: 100% with no standing verdict is close to the limit, never "At the limit"; a figure past its reset is gone', async () => {
    useApp.setState({ accountUsage: null, usage: { enabled: true, accounts: [
      { label: 'Full', provider: 'claude', windows: [{ id: 'seven_day', percent: 100 }, { id: 'five_hour', percent: 97, resetsAt: Date.now() - 1 }], reportedAt: Date.now() },
    ] } });
    await render(wrap(<UsageScreen />));
    expect(screen.getByTestId('usage-value-0-seven_day')).toHaveTextContent(/0% left · Close to the limit/);
    expect(screen.queryByTestId('usage-window-0-five_hour')).toBeNull();
  });

  it('IDX-1529: with the full reading, an old figure says its age', async () => {
    const now = Date.now();
    useApp.setState({
      profiles: [{ id: 'p1', label: 'Personal', provider: 'claude', kind: 'claude' } as never],
      usage: { enabled: true, accounts: [{ label: 'Personal', provider: 'claude', windows: [{ id: 'seven_day', percent: 81 }], reportedAt: now }] },
      accountUsage: [{ accountId: 'p1', updatedAt: now, windows: [{ id: 'seven_day', percent: 81, at: now - 30 * 60_000 }] }],
    });
    await render(wrap(<UsageScreen />));
    expect(screen.getByTestId('usage-value-0-seven_day')).toHaveTextContent(/^19% left · Close to the limit · as of 30 min ago$/);
  });

  it('explains the Lab when it is off', async () => {
    useApp.setState({ usage: { enabled: false, accounts: [] } });
    await render(wrap(<UsageScreen />));
    // IDX-1354: one empty-state voice: the first sentence is the title (no full stop), the rest the hint. The words are unchanged.
    expect(screen.getByText('Usage on the phone is off')).toBeTruthy();
    expect(screen.getByText(PHONE_USAGE.copy.off.split('. ')[1]!)).toBeTruthy();
  });

});
