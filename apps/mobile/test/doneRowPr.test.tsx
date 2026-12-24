import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { PrInfo, Session } from '@idx/protocol/schemas';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';

// IDX-1164 (wave 3, lane K5): the pull request chip shows in the native Inbox Done rows (a picture suggested it was missing). It was text in the detail line;
// it is now the chip itself, as on the phone web: "#894 ✕ Checks failing", opening the pull request.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: Date.now() - 1000, ...over } as unknown as Session);
const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894', ...over });

describe('Inbox Done rows: pull request chip', () => {
  afterEach(async () => { await cleanup(); usePrs.setState({ byChat: {}, fixSentAt: {} }); });
  it('a Done chat with a pull request shows the chip; one without shows none', async () => {
    useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, homeAt: Date.now(), offlineSince: null, v2: true, tab: 'inbox', waiting: {}, inboxNote: null, route: { name: 'inbox' }, projects: [], snoozes: [],
      sessions: { d1: session('d1'), d2: session('d2') }, attention: [] });
    putPr('d1', { pr: pr(), checks: [], loaded: true });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxV2 /></SafeAreaProvider>);
    const row = screen.getByTestId('chat-d1');
    const chip = within(row).getByTestId('pr-chip');
    expect(chip).toHaveTextContent('#894✕Checks failing');
    expect(chip.props.accessibilityLabel).toMatch(/^PR #894/);
    expect(within(screen.getByTestId('chat-d2')).queryByTestId('pr-chip')).toBeNull();
  });
});
