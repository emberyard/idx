import type * as React from 'react';
import { StyleSheet } from 'react-native';
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NO_SAFETY } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { SettingsSheet } from '../src/chat/SettingsSheet';
import { useApp } from '../src/store';

/*
 * IDX-1529 (owner, 26 Nov: "usage limits on chats shown wrong"): the chat's details sheet showed the limits of the FIRST account of the
 * chat's CLI, in its own "N% left" template. It now shows the chat's own account (by its id), the desktop's figure text, the window that
 * binds this chat first and, for an old figure, its age.
 */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

const session = { id: 's1', projectId: 'p', kind: 'claude', profileId: 'work', model: 'claude-sonnet-5', status: 'idle', title: 'A chat', lastEventAt: 1, createdAt: 1, permissionMode: 'default' } as unknown as Session;

describe('chat details limits (IDX-1529)', () => {
  it('shows the chat\'s own account and its figures, not the first account of the CLI', async () => {
    const now = Date.now();
    useApp.setState({
      profiles: [
        { id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude' } as never,
        { id: 'work', label: 'Work', provider: 'claude', kind: 'claude' } as never,
      ],
      usage: null,
      accountUsage: [
        { accountId: 'personal', updatedAt: now, windows: [{ id: 'seven_day', percent: 95, at: now }] },
        { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 81, at: now - 40 * 60_000, resetsAt: now + 86_400_000 }, { id: 'five_hour', percent: 12, at: now }, { id: 'seven_day_opus', percent: 99, at: now }] },
      ],
    });
    await render(wrap(<SettingsSheet conn={{} as never} online={false} visible session={session} safety={NO_SAFETY} onClose={() => {}} onMode={() => {}} error={null} />));
    expect(screen.getByTestId('sheet-account')).toHaveTextContent('Work');
    // The binding window first, in the desktop's words: 81% used = "19% left"; never Personal's 95%.
    expect(screen.getByTestId('sheet-limit-row-seven_day-figure')).toHaveTextContent('81% used · 19% left');
    expect(screen.queryByText('5% left')).toBeNull();
    // An old figure says its age; the Opus week does not bind a Sonnet chat.
    expect(screen.getByTestId('sheet-limit-row-seven_day-reset')).toHaveTextContent(/as of 40 min ago/);
    expect(screen.queryByTestId('sheet-limit-seven_day_opus')).toBeNull();
    expect(screen.getByTestId('sheet-limit-row-five_hour-figure')).toHaveTextContent('12% used · 88% left');
    // IDX-1534: each window draws the one bar (fill = what is used).
    expect(StyleSheet.flatten(screen.getByTestId('sheet-limit-row-five_hour-bar-fill').props.style)).toMatchObject({ width: '12%' });
  });

  it('shows no limits when the phone holds no reading for the chat\'s account (never 0% or another account\'s)', async () => {
    useApp.setState({ profiles: [], usage: null, accountUsage: [{ accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 50 }] }] });
    await render(wrap(<SettingsSheet conn={{} as never} online={false} visible session={session} safety={NO_SAFETY} onClose={() => {}} onMode={() => {}} error={null} />));
    expect(screen.queryByTestId('sheet-limits')).toBeNull();
  });
});
