import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WORDS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Attention, PrInfo, Session } from '@idx/protocol/schemas';
import { WorkScreen as InboxV2 } from '../src/screens/Work';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';

// IDX-1164: a finished chat must not be silent about its pull request. Since ticket 1904 the row says it only when the checks fail, in one red line.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: `Chat ${id}`, status: 'idle', archived: false, lastEventAt: Date.now() - 1000, ...over } as unknown as Session);
const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894', ...over });

describe('Inbox: a finished chat with a failing pull request', () => {
  afterEach(async () => { await cleanup(); usePrs.setState({ byChat: {}, fixSentAt: {} }); });
  it('waits in Needs you and says the checks fail; one without a pull request is just a result to review', async () => {
    const done = (sessionId: string) => ({ sessionId, projectId: 'p', kind: 'done', since: 1 }) as unknown as Attention;
    useApp.setState({ conn: 'online', hosts: [], homeLoaded: true, homeAt: Date.now(), offlineSince: null, v2: true, tab: 'inbox', waiting: {}, inboxNote: null, route: { name: 'inbox' }, projects: [], snoozes: [],
      sessions: { d1: session('d1'), d2: session('d2') }, attention: [done('d1'), done('d2')] });
    putPr('d1', { pr: pr(), checks: [], loaded: true });
    await render(<SafeAreaProvider initialMetrics={frame}><InboxV2 /></SafeAreaProvider>);
    expect(screen.getByTestId('needs-d1')).toHaveTextContent(WORDS.inbox.checksFail(894), { exact: false });
    expect(screen.queryByTestId('review-d1')).toBeNull();
    expect(screen.getByTestId('review-d2')).not.toHaveTextContent(PHONE_NATIVE.needs.extra.checks, { exact: false });
  });
});
