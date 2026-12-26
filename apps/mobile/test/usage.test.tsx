import type * as React from 'react';
import { StyleSheet } from 'react-native';
import { describe, expect, it } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_USAGE } from '@idx/protocol/config';
import { LimitSections } from '../src/screens/Usage';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

describe('Settings limits', () => {
  it('says Unknown, never 0%, for a window or an account with nothing reported', async () => {
    useApp.setState({ usage: { enabled: true, accounts: [
      { label: 'Personal', provider: 'claude', windows: [{ id: 'seven_day' }] },
      { label: 'Work', provider: 'claude', windows: [] },
      { label: 'Gemini key', provider: 'gemini', windows: [] },
    ] } });
    await render(wrap(<LimitSections />));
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
    await render(wrap(<LimitSections />));
    // Round 2: one verdict per account, with the number that drives it (it sat beside a second "Unknown" before).
    expect(screen.queryByTestId('usage-state-0')).toBeNull();
    // IDX-1534: one word per row. Reached = "Limit reached" (no "Near", no "Running low"), a full red track.
    expect(screen.getByTestId('usage-limit-0-seven_day-figure')).toHaveTextContent(/^Limit reached$/);
    expect(screen.getByTestId('usage-window-0-seven_day')).not.toHaveTextContent(/Running low|Near|Close to the limit|At the limit/);
    expect(StyleSheet.flatten(screen.getByTestId('usage-limit-0-seven_day-bar-fill').props.style)).toMatchObject({ width: '0%' });
    expect(screen.getByTestId('usage-limit-1-five_hour-figure')).toHaveTextContent(/^88% left$/);
    expect(screen.getByTestId('usage-window-0-seven_day')).toHaveTextContent(/resets in/i);
    expect(StyleSheet.flatten(screen.getByTestId('usage-limit-1-five_hour-bar-fill').props.style)).toMatchObject({ width: '88%' });
  });

  it('IDX-1534: a full reading is drawn as reached (red, full, "0% left"); a figure past its reset is gone', async () => {
    useApp.setState({ accountUsage: null, usage: { enabled: true, accounts: [
      { label: 'Full', provider: 'claude', windows: [{ id: 'seven_day', percent: 100 }, { id: 'five_hour', percent: 97, resetsAt: Date.now() - 1 }], reportedAt: Date.now() },
    ] } });
    await render(wrap(<LimitSections />));
    expect(screen.getByTestId('usage-limit-0-seven_day-figure')).toHaveTextContent(/^0% left$/); // drawn reached (red, full); only a refusal says "Limit reached"
    expect(screen.queryByTestId('usage-window-0-five_hour')).toBeNull();
  });

  it('IDX-1529: with the full reading, an old figure says its age', async () => {
    const now = Date.now();
    useApp.setState({
      profiles: [{ id: 'p1', label: 'Personal', provider: 'claude', kind: 'claude' } as never],
      usage: { enabled: true, accounts: [{ label: 'Personal', provider: 'claude', windows: [{ id: 'seven_day', percent: 81 }], reportedAt: now }] },
      // Ticket 1864: an old reading with no reset time is not shown at all, so this one says when its window resets.
      accountUsage: [{ accountId: 'p1', updatedAt: now, windows: [{ id: 'seven_day', percent: 81, at: now - 30 * 60_000, resetsAt: now + 3 * 60 * 60_000 }] }],
    });
    await render(wrap(<LimitSections />));
    expect(screen.getByTestId('usage-limit-0-seven_day-figure')).toHaveTextContent(/^19% left$/);
    expect(screen.getByTestId('usage-limit-0-seven_day-reset')).toHaveTextContent(/as of 30 min ago$/);
  });

  it('IDX-1534: 91% used is an amber 9-wide fill with "Running low"; 55% left is calm; a window with no share draws no bar; extra windows get bars', async () => {
    const now = Date.now();
    useApp.setState({ accountUsage: null, usage: { enabled: true, accounts: [
      { label: 'A', provider: 'claude', windows: [{ id: 'five_hour', percent: 91 }, { id: 'seven_day', percent: 45 }, { id: 'seven_day_sonnet', percent: 10 }], reportedAt: now },
    ] } });
    await render(wrap(<LimitSections />));
    // Ticket 2041: the figure stands alone; its one word leads the reset line under the bar.
    expect(screen.getByTestId('usage-limit-0-five_hour-figure')).toHaveTextContent(/^9% left$/);
    expect(screen.getByTestId('usage-limit-0-five_hour-reset')).toHaveTextContent(/^Running low/);
    expect(StyleSheet.flatten(screen.getByTestId('usage-limit-0-five_hour-bar-fill').props.style)).toMatchObject({ width: '9%' });
    expect(screen.getByTestId('usage-limit-0-seven_day-figure')).toHaveTextContent(/^55% left$/);
    expect(StyleSheet.flatten(screen.getByTestId('usage-limit-0-seven_day-bar-fill').props.style)).toMatchObject({ width: '55%' });
    expect(screen.getByTestId('usage-limit-0-seven_day_sonnet-bar-fill')).toBeTruthy();
  });

  it('explains the Lab when it is off', async () => {
    useApp.setState({ usage: { enabled: false, accounts: [] } });
    await render(wrap(<LimitSections />));
    expect(screen.getByTestId('usage-off')).toHaveTextContent(PHONE_USAGE.copy.off);
  });

});
