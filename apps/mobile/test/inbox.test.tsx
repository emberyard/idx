import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { WorkScreen as InboxScreen } from '../src/screens/Work';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describe('Inbox screen', () => {
  it('IDX-743: says Loading before the first lists, offline when the Mac is away, and (ticket 1375) the welcome with New chat when there are no chats', async () => {
    useApp.setState({ conn: 'connecting', hosts: [], sessions: {}, attention: [], snoozes: [], projects: [], homeLoaded: false });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxScreen /></SafeAreaProvider>);
    expect(screen.getByTestId('inbox-loading')).toBeTruthy();
    useApp.setState({ conn: 'offline' });
    expect(await screen.findByTestId('inbox-offline')).toHaveTextContent(new RegExp(PHONE_NATIVE.inbox.offlineTitle));
    useApp.setState({ conn: 'online', homeLoaded: true });
    expect(await screen.findByTestId('inbox-welcome')).toHaveTextContent(new RegExp(PHONE_NATIVE.inbox.welcomeTitle));
  });
});
