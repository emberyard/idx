import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message, Project, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', projects: [], sessions: {}, attention: [], chats: {}, waiting: {}, results: {} }); });
const project = { id: 'p1', name: 'idx', path: '/w', kind: 'folder' } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Chat', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;
const rows = (from: number, n: number): Message[] => Array.from({ length: n }, (_, i) => ({ id: `m${from + i}`, sessionId: 's1', role: 'user', ts: from + i, parts: [{ type: 'text', text: `row ${from + i}` }] }) as unknown as Message);
const page = PHONE_REMOTE.app.pageSize;
const recent = rows(1000, page);

describe('W-14 Load earlier', () => {
  const setup = (call: unknown) => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session }, attention: [], safety: NO_SAFETY, waiting: {}, results: {}, chats: { s1: { messages: recent, pending: [], streaming: {}, loaded: true } } as never });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><ChatScreen id="s1" /></ConnContext.Provider>);
  };
  it('a failure says so (no unhandled rejection) and the button works again', async () => {
    const call = vi.fn(async (m: string, p?: { beforeTs?: number }) => {
      if (m === 'session.messages') { if (p?.beforeTs !== undefined) throw new Error('offline'); return { messages: recent, pendingPermissions: [] }; }
      return {};
    });
    setup(call);
    await act(async () => { fireEvent.click(await screen.findByTestId('load-earlier')); });
    expect(screen.getByTestId('earlier-note').textContent).toBe(PHONE_WEB.copy.earlier.failed);
    expect((screen.getByTestId('load-earlier') as HTMLButtonElement).disabled).toBe(false);
  });
  it('shows a loading state, disabled, while the page is on its way, then prepends it', async () => {
    let release: (v: unknown) => void = () => undefined;
    const call = vi.fn(async (m: string, p?: { beforeTs?: number }) => {
      if (m === 'session.messages') { if (p?.beforeTs !== undefined) return new Promise((r) => { release = r; }); return { messages: recent, pendingPermissions: [] }; }
      return {};
    });
    setup(call);
    await act(async () => { fireEvent.click(await screen.findByTestId('load-earlier')); });
    const btn = screen.getByTestId('load-earlier') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe(PHONE_WEB.copy.earlier.loading);
    await act(async () => { release({ messages: rows(1, 3), pendingPermissions: [] }); });
    expect(usePhone.getState().chats.s1?.messages.length).toBe(page + 3);
  });
});
