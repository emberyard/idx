import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_PRESENCE } from '@idx/protocol/config';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { agentLineFor } from '@idx/phone-core';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

/**
 * Ticket 1387: a chat whose agent is switched off on the Mac, or not installed there, shows one plain line instead of a send that fails
 * with the start error. Web phone (rendered) and the shared rule the iPhone app uses (phone-core). Invented names.
 */
const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'grok', kind: 'grok', title: 'Tidy the tests', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const profiles = (grok: Record<string, unknown>) => [{ id: 'personal', provider: 'claude' }, { id: 'grok', provider: 'grok', ...grok }] as unknown as Profile[];

afterEach(() => { cleanup(); window.location.hash = ''; window.localStorage.clear(); });

describe('phone: a chat on an agent that cannot run', () => {
  it('shared rule: off, missing, running, unknown account, older Mac with no mark', () => {
    expect(agentLineFor(profiles({ available: false, off: true }), 'grok')).toEqual({ state: 'off', line: AGENT_PRESENCE.phoneOffLine('Grok') });
    expect(agentLineFor(profiles({ available: false }), 'grok')).toEqual({ state: 'missing', line: AGENT_PRESENCE.phoneMissingLine('Grok') });
    expect(agentLineFor(profiles({}), 'grok')).toBeNull();
    expect(agentLineFor(profiles({}), 'nobody')).toBeNull();
    expect(agentLineFor(profiles({ available: false }), undefined)).toBeNull();
  });

  it('web phone: the line shows where the message box was, and nothing is sent', async () => {
    const call = vi.fn(async (method: string) => (method === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, attention: [], chats: {}, safety: NO_SAFETY, profiles: profiles({ available: false, off: true }) });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><ChatScreen id="s1" /></ConnContext.Provider>);
    const line = await screen.findByText(AGENT_PRESENCE.phoneOffLine('Grok'));
    expect(line.closest('[data-agent-line]')).toHaveAttribute('data-agent-line', 'off');
    expect(document.querySelector('form.composer')).toHaveAttribute('hidden');
    expect(call.mock.calls.some(([m]) => m === 'session.send')).toBe(false);
  });
});
