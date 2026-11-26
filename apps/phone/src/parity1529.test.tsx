import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SEND_LATENCY } from '@idx/protocol/config';
import { needsYouCount } from '@idx/phone-core';
import type { Attention, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { ProjectScreen } from './screens/Project';
import { NO_SAFETY, usePhone } from './store';

/* IDX-1529: web phone app fixes from the phone parity audit. */
const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', model: 'claude-sonnet-4-5', ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/tmp/app', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const profiles = [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[];
const SAFETY = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null, alwaysBypassIntroduced: false, imported: true };
const connOf = (call: (m: string, p: unknown) => unknown) => ({ call: vi.fn(async (m: string, p: unknown) => (m === 'safety.get' ? SAFETY : call(m, p))) } as unknown as Connection);

afterEach(() => { cleanup(); usePhone.setState({ conn: 'online', projects: [], sessions: {}, chats: {}, safety: NO_SAFETY, profiles: [], attention: [] }); });

describe('web phone parity (IDX-1529)', () => {
  it('a working chat shows no Stop while the Mac is unreachable (as on the iPhone)', async () => {
    usePhone.setState({ conn: 'offline', projects: [project], profiles, sessions: { s1: session({ status: 'working' }) }, chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    render(<ConnContext.Provider value={connOf((m) => (m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}))}><ChatScreen id="s1" /></ConnContext.Provider>);
    await screen.findByTestId('composer');
    expect(screen.queryByTestId('stop')).toBeNull();
  });

  it('the project page counts Needs you from the attention list, never a bare needs_you status', () => {
    usePhone.setState({ conn: 'online', projects: [project], profiles, loadedAt: 1,
      sessions: { a: session({ id: 'a', status: 'needs_you' }), b: session({ id: 'b' }) },
      attention: [{ sessionId: 'b', projectId: 'p1', kind: 'permission', since: 1 } as unknown as Attention] });
    render(<ConnContext.Provider value={connOf(() => ({}))}><ProjectScreen id="p1" /></ConnContext.Provider>);
    expect(screen.getAllByText(new RegExp(needsYouCount(1))).length).toBeGreaterThan(0);
    expect(screen.queryByText(new RegExp(needsYouCount(2)))).toBeNull();
  });

  it('New chat: a message too long for the phone is said before any chat is made', async () => {
    const call = vi.fn(async (m: string) => (m === 'safety.get' ? SAFETY : {}));
    usePhone.setState({ conn: 'online', projects: [project], profiles, sessions: {} });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><NewChat projectId="p1" /></ConnContext.Provider>);
    fireEvent.change(screen.getByTestId('first-message'), { target: { value: 'a'.repeat(SEND_LATENCY.phoneMaxChars + 1) } });
    fireEvent.click(screen.getByTestId('start-chat'));
    expect(await screen.findByText(SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars))).toBeTruthy();
    expect(call).not.toHaveBeenCalledWith('session.create', expect.anything());
  });
});
