import { useState } from 'react';
import type * as React from 'react';
import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { macNameOf } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { ChatLimit } from '../src/chat/ChatLimit';
import { emitWake } from '../src/live';
import { useApp } from '../src/store';

/*
 * IDX-1529 (owner, 26 Nov: "usage limits on chats shown wrong") and ticket 2000: the figure at the top of a chat is the chat's own account (by
 * its id) and the window that binds this chat first; with nothing reported there is nothing here: "This chat" says so (ticket 2050). A tap opens Settings' bars, this account first.
 */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;

const session = { id: 's1', projectId: 'p', kind: 'claude', profileId: 'work', model: 'claude-sonnet-5', status: 'idle', title: 'A chat', lastEventAt: 1, createdAt: 1, permissionMode: 'default' } as unknown as Session;

const offline = { call: async () => null } as never;
function Held(p: { conn: React.ComponentProps<typeof ChatLimit>['conn']; online: boolean }) {
  const [open, setOpen] = useState(false);
  return <ChatLimit {...p} session={session} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} />;
}
const view = () => render(wrap(<Held conn={offline} online={false} />));

describe('the chat\'s limit (ticket 2000)', () => {
  it('shows the chat\'s own account and the window that binds, not the first account of the CLI', async () => {
    const now = Date.now();
    useApp.setState({
      profiles: [
        { id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude' } as never,
        { id: 'work', label: 'Work', provider: 'claude', kind: 'claude' } as never,
      ],
      usage: { enabled: true, accounts: [
        { label: 'Personal', provider: 'claude', windows: [{ id: 'seven_day', percent: 95 }] },
        { label: 'Work', provider: 'claude', windows: [{ id: 'seven_day', percent: 81 }] },
      ] } as never,
      accountUsage: [
        { accountId: 'personal', updatedAt: now, windows: [{ id: 'seven_day', percent: 95, at: now }] },
        { accountId: 'work', updatedAt: now, windows: [{ id: 'seven_day', percent: 81, at: now, resetsAt: now + 86_400_000 }, { id: 'five_hour', percent: 12, at: now }, { id: 'seven_day_opus', percent: 99, at: now }] },
      ],
    });
    await view();
    // 81% used = "19% left"; never Personal's 5%, and the Opus week does not bind a Sonnet chat.
    expect(screen.getByTestId('chat-limit-text')).toHaveTextContent('19% left');
    // IDX-2057: beside the context ring only what is left; the window's name is read out.
    expect(screen.getByTestId('chat-limit').props.accessibilityLabel).toMatch(/^Week 19% left/);
    expect(screen.getByTestId('chat-context-ring', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-limit'));
    expect(screen.getByTestId('usage-account-0')).toHaveTextContent(/Work/);
  });

  it('says how old an old reading is, and reads the Mac again on opening the chat and on coming back', async () => {
    const then = Date.now() - 2 * 3_600_000;
    useApp.setState({ profiles: [], usage: null, accountUsage: [{ accountId: 'work', updatedAt: then, windows: [{ id: 'seven_day', percent: 70, at: then, resetsAt: then + 86_400_000 }] }] });
    await view();
    expect(screen.getByTestId('chat-limit-age')).toHaveTextContent('as of 2 h ago');
    const asked: string[] = [];
    const live = { call: async (m: string) => { asked.push(m); return m === 'account.usage' ? [{ accountId: 'work', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 96, at: Date.now() }] }] : null; } } as never;
    await screen.unmount();
    await render(wrap(<Held conn={live} online />));
    expect(await screen.findByText('4% left')).toBeTruthy();
    expect(screen.queryByTestId('chat-limit-age')).toBeNull();
    await act(async () => { emitWake(); });
    expect(asked.filter((m) => m === 'account.usage')).toHaveLength(2);
    await screen.unmount();
  });

  it('draws nothing when the phone holds no reading for the chat\'s account (never 0% or another account\'s)', async () => {
    useApp.setState({ profiles: [], usage: null, accountUsage: [{ accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 50 }] }] });
    await view();
    expect(screen.queryByTestId('chat-limit')).toBeNull();
  });
});

describe('the Mac\'s name (ticket 2000)', () => {
  it('comes from a Tailscale or .local address; an IP or a relay names no computer', () => {
    expect(macNameOf({ origin: 'http://192.168.1.5:7421', addresses: ['https://studio.tail12.ts.net'] })).toBe('studio');
    expect(macNameOf({ origin: 'http://Studio-Mac.local:7421' })).toBe('Studio-Mac');
    expect(macNameOf({ origin: 'http://192.168.1.5:7421' })).toBeUndefined();
    expect(macNameOf({ origin: 'https://relay.example.com/r/abc' })).toBeUndefined();
    expect(macNameOf(null)).toBeUndefined();
  });
});
