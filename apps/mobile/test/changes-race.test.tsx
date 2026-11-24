import type * as React from 'react';
import { describe, expect, it } from '@jest/globals';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { ChangesScreen } from '../src/screens/Changes';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

describe('changes load', () => {
  it('a slow diff for the previous turn does not replace the turn now on screen', async () => {
    const pending = new Map<string, (value: unknown) => void>();
    const conn = {
      call: (_method: string, params: { messageId: string }) => new Promise((resolve) => { pending.set(params.messageId, resolve); }),
    } as unknown as Connection;
    useApp.setState({ conn: 'online', sessions: { s: { id: 's', title: 'Chat', projectId: 'p', kind: 'claude', status: 'idle', archived: false, lastEventAt: 1 } as unknown as Session } });
    const view = await render(wrap(<ChangesScreen conn={conn} id="s" summaryId="a" />));
    await view.rerender(wrap(<ChangesScreen conn={conn} id="s" summaryId="b" />));
    await waitFor(() => expect(typeof pending.get('b')).toBe('function'));
    const file = (path: string) => [{ path, patch: '@@ -1 +1 @@\n+x\n', add: 1, del: 0 }];
    await act(async () => { pending.get('b')!(file('b.ts')); });
    await waitFor(() => expect(screen.getByText(/b\.ts/)).toBeTruthy());
    await act(async () => { pending.get('a')!(file('a.ts')); });
    expect(screen.queryByText(/a\.ts/)).toBeNull();
    expect(screen.getByText(/b\.ts/)).toBeTruthy();
  });
});
