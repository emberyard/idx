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
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/Unknown/);
    expect(screen.queryByText(/0% used/)).toBeNull();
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
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/100% · At the limit/);
    expect(screen.getByTestId('usage-window-1-five_hour')).toHaveTextContent(/^5-hour12%/);
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/resets in/i);
    expect(screen.getByTestId('usage-meter-1-five_hour')).toBeTruthy();
  });

  it('explains the Lab when it is off', async () => {
    useApp.setState({ usage: { enabled: false, accounts: [] } });
    await render(wrap(<UsageScreen />));
    // IDX-1354: one empty-state voice: the first sentence is the title (no full stop), the rest the hint. The words are unchanged.
    expect(screen.getByText('Usage on the phone is off')).toBeTruthy();
    expect(screen.getByText(PHONE_USAGE.copy.off.split('. ')[1]!)).toBeTruthy();
  });

});
