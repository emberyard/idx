import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Permission } from '@idx/protocol/schemas';
import { Approval } from '../src/chat/Approval';
import { pendingAllows, resetPendingAllows } from '../src/safeAllow';
import { useApp } from '../src/store';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { dropMac, liveMac } from './liveMac';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const perm = (): Permission => ({ id: 'perm1', sessionId: 'a', tool: 'Bash', input: { command: 'ls' }, title: 'List', risk: { level: 'safe', reason: 'Reads.' } } as unknown as Permission);

describe('failed approval calls', () => {
  jest.setTimeout(20_000);
  const rejected: unknown[] = [];
  const onReject = (reason: unknown) => { rejected.push(reason); };
  afterEach(async () => {
    process.off('unhandledRejection', onReject);
    rejected.length = 0;
    resetPendingAllows();
    dropMac();
    await cleanup();
    useApp.setState({ inboxNote: null, route: { name: 'inbox' }, history: [] });
  });


  it('an Allow the Mac refuses is shown on the card', async () => {
    process.on('unhandledRejection', onReject);
    // The request still waits on the Mac, and the Mac says no to the Allow.
    const conn = { call: jest.fn(async (m: string) => { if (m === 'session.messages') return { messages: [], pendingPermissions: [perm()] }; throw new RpcError(RpcErrorCode.Forbidden, 'allow failed'); }) } as unknown as Connection;
    useApp.setState({ conn: 'online', route: { name: 'chat', id: 'a' } });
    liveMac(conn);
    await render(<SafeAreaProvider initialMetrics={frame}><Approval p={perm()} sessionId="a" conn={conn} /></SafeAreaProvider>);
    await act(async () => { pendingAllows.pressAllow('perm1', 'a'); });
    await act(async () => { pendingAllows.runNow('perm1'); });
    // Ticket 1899: said in the app's own words, under the card of that chat.
    expect(await screen.findByTestId('answer-failed')).toHaveTextContent(APPROVAL_FLOW.copy.failed, { exact: false });
    await new Promise<void>((r) => setTimeout(r, 20));
    expect(rejected).toEqual([]);
  });
});
