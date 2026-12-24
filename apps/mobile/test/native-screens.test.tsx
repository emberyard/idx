import type * as React from 'react';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_USAGE } from '@idx/protocol/config';
import { workingLine } from '../src/screens/ChatV2';
import { phoneOutbox } from './queue';
import { dropMac, liveMac } from './liveMac';
import { Prose } from '../src/screens/ChatParts';
import { ChatsScreen } from '../src/screens/Chats';
import { SettingsScreen } from '../src/screens/Settings';
import { UpdateNeededScreen } from '../src/screens/UpdateNeeded';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>);
const conn = { call: jest.fn(async () => ({ models: [], source: 'cli' })) } as unknown as Connection;

afterEach(() => { cleanup(); dropMac(); useApp.setState({ conn: 'online' }); });

describe('IDX-1185 native screens', () => {
  it('the update screen names the Mac when the Mac is older and offers read-only', async () => {
    const read = jest.fn();
    await wrap(<UpdateNeededScreen kind="macOld" hostVersion="0.1.40" minVersion="0.1.58" origin="https://mac.ts.net" onTryAgain={() => undefined} onReadOnly={read} />);
    expect(screen.getByTestId('update-title')).toHaveTextContent('Update IDX on your Mac');
    expect(screen.getByTestId('update-body')).toHaveTextContent('This iPhone needs IDX 0.1.58 or later on the Mac');
    expect(screen.queryByText(/IDX Remote/)).toBeNull();
    await fireEvent.press(screen.getByTestId('update-readonly'));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('Settings shows the limits itself, with no page behind them', async () => {
    useApp.setState({ conn: 'offline', hosts: [{ origin: 'https://mac.ts.net', label: 'Studio' } as never], compat: null, usage: null });
    await wrap(<SettingsScreen conn={conn} origin="https://mac.ts.net" />);
    expect(screen.getByTestId('settings-limits')).toBeTruthy();
    expect(screen.getByTestId('usage-empty')).toHaveTextContent(PHONE_USAGE.copy.empty);
  });

  it('the live line names the step and the elapsed time', () => {
    const line = workingLine(
      [{ role: 'user', ts: 1_000 }],
      [{ id: 't', name: 'Edit', input: { file_path: 'src/Footer.tsx' }, state: 'running', output: '' } as never],
      1_000 + 4 * 60_000 + 1_000,
    );
    expect(line).toContain('Editing Footer.tsx'); // the running step itself, present tense (IDX-1244)
    expect(line).toContain('4m 01s');
  });

  it('a markdown table renders as a grid', async () => {
    await wrap(<Prose text={'| A | B |\n| --- | --- |\n| one | two |'} />);
    expect(screen.getByTestId('md-table-grid')).toBeTruthy();
    expect(screen.queryByTestId('md-table')).toBeNull();
    expect(screen.getByText('one')).toBeTruthy();
  });

  it('the outbox survives an unmount', async () => {
    useApp.setState({ conn: 'offline' });
    liveMac(conn); // offline, a message is kept on the phone: the store of the paired Mac is open
    phoneOutbox.enqueue('chat-1', 'hold this');
    const first = await wrap(<ChatsScreen />);
    await first.unmount();
    expect(phoneOutbox.replay('chat-1')).toEqual(['hold this']);
    await act(async () => { phoneOutbox.enqueue('chat-1', 'and this'); });
    expect(phoneOutbox.replay('chat-1')).toEqual(['hold this', 'and this']);
  });
});

describe('IDX-1884 a named chat on the iPhone', () => {
  const ID = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';

  it('a sent message shows the chat by name, never a raw link or id, and a press opens it', async () => {
    useApp.setState({ sessions: { [ID]: { id: ID, projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Conversations and replies' } as never } });
    await wrap(<Prose text={`for [old name](idx://chat/${ID})\n${ID} please`} />);
    console.log('TREE', String(JSON.stringify(screen.toJSON())).slice(0, 700), 'ROOT', useApp.getState().route.name);
    const chip = screen.getByTestId('chat-chip');
    expect(chip).toHaveTextContent(/Conversations and replies/);
    expect(screen.queryByText(/idx:\/\//)).toBeNull();
    expect(screen.queryByText(new RegExp(ID))).toBeNull();
    await fireEvent.press(chip);
    expect(useApp.getState().route).toEqual({ name: 'chat', id: ID });
  });
});
