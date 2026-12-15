import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

/* Ticket 1692: a working chat takes a new message from the web phone app without Stop first (as on the iPhone and the Mac). */
const session = { id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'working', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', model: 'm' } as unknown as Session;
const project = { id: 'p1', name: 'App', path: '/tmp/app', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const profiles = [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[];
const SAFETY = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null, alwaysBypassIntroduced: false, imported: true };

afterEach(() => { cleanup(); usePhone.setState({ conn: 'online', projects: [], sessions: {}, chats: {}, safety: NO_SAFETY, profiles: [], attention: [] }); });

describe('send while the chat works (ticket 1692)', () => {
  it('Stop while the box is empty; typed text gets Send and reaches the Mac without stopping the turn', async () => {
    const call = vi.fn(async (m: string) => (m === 'safety.get' ? SAFETY : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
    usePhone.setState({ conn: 'online', projects: [project], profiles, sessions: { s1: session }, chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><ChatScreen id="s1" /></ConnContext.Provider>);
    const box = await screen.findByTestId('composer');
    expect(screen.getByTestId('stop')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'also check the footer' } });
    expect(screen.getByTestId('stop')).toBeTruthy(); // Stop stays as its own button
    expect(screen.getByTestId('send')).toBeTruthy();
    fireEvent.click(screen.getByTestId('send'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.send', expect.objectContaining({ id: 's1' })));
    expect(call).not.toHaveBeenCalledWith('session.interrupt', expect.anything());
    fireEvent.change(box, { target: { value: 'more' } });
    fireEvent.click(screen.getByTestId('stop'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.interrupt', { id: 's1' }));
  });
});
