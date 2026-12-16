import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KEEP_AWAKE } from '#config';
import type { HostSettings } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { ChatChangedSetting } from './ChatChangedSetting';
import { SettingsView } from './SettingsView';

// ticket 1747: a setting changed elsewhere (a chat through the tools, another window) reaches an open window at once.
describe('ticket 1747: settings.changed reaches the window', () => {
  it('an open Settings row takes the new value from the event, without a reload', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }) } as never);
    renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` })).toBeInTheDocument();
    act(() => { client.emit('settings.changed', { keys: ['keepAwake'], settings: { sandboxCleanupDays: 14, keepAwake: 'never' } as HostSettings }); });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: Never` })).toBeInTheDocument();
  });

  it('a change by a chat shows one line naming the chat and the setting, and Undo asks the host to put it back; a change by the person shows nothing', async () => {
    const client = createFakeHost({ 'mcp.undo': () => ({}) } as never);
    const s1 = makeSession({ id: 's1', title: 'Helper chat' });
    renderWithIdx(<><ChatChangedSetting /><ToastViewport /></>, { client, state: { sessions: { s1 } } });
    act(() => { client.emit('settings.changed', { keys: ['keepAwake'], settings: {} as HostSettings }); });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    act(() => { client.emit('settings.changed', { keys: ['keepAwake'], settings: {} as HostSettings, by: { chatId: 's1', changeId: 'ch-1' } }); });
    expect(await screen.findByText(/Helper chat changed Keep the Mac awake while chats work/)).toBeInTheDocument();
    await act(async () => { screen.getByRole('button', { name: 'Undo' }).click(); });
    expect(client.calls).toContainEqual({ method: 'mcp.undo', params: { id: 'ch-1' } });
  });
});
