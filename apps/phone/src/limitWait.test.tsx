import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LimitResume, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext, loadHome } from './app';
import type { Connection } from './connection';
import { ProjectScreen } from './screens/Project';
import { NO_SAFETY, usePhone } from './store';

/** ticket 897: the phone's chat list says which chats the Mac continues when their usage limit resets. */
const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'personal', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const wait = (sessionId: string, state: LimitResume['state'] = 'waiting'): LimitResume => ({ sessionId, projectId: 'p1', profileId: 'personal', kind: 'claude', at: Date.now() + 3_600_000, state, source: 'auto', tries: 0, since: 1 });

afterEach(() => { cleanup(); window.location.hash = ''; });

describe('limit wait on the phone (ticket 897)', () => {
  const conn = { call: vi.fn(async () => ({})) } as unknown as Connection;
  it('a waiting chat says "Waiting for Claude limit · resumes <time>" in its row; a stopped one does not', () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { a: session('a', { preview: 'first ask' }), b: session('b', { preview: 'other' }) }, attention: [], snoozes: [], limitWaits: [wait('a'), wait('b', 'stopped')], chats: {}, safety: NO_SAFETY, profiles: [{ id: 'personal', provider: 'claude' }] as unknown as Profile[], loadedAt: 1 });
    render(<ConnContext.Provider value={conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    const rows = screen.getAllByTestId('chat-limit-wait');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/^Waiting for Claude limit · resumes /);
    expect(within(screen.getByTestId('chats')).getByText('other')).toBeInTheDocument();
  });

  it('loadHome reads the waits; an older Mac that does not know them leaves none', async () => {
    const base = async (m: string) => {
      if (m === 'project.list') return [project];
      if (m === 'session.list') return [session('a')];
      if (m === 'attention.list' || m === 'profile.list' || m === 'snooze.list') return [];
      if (m === 'limitResume.list') return [wait('a')];
      return {};
    };
    await loadHome({ call: vi.fn(base) } as unknown as Connection);
    await vi.waitFor(() => expect(usePhone.getState().limitWaits?.map((x) => x.sessionId)).toEqual(['a']));
    await loadHome({ call: vi.fn(async (m: string) => { if (m === 'limitResume.list') throw new Error('Method not found'); return base(m); }) } as unknown as Connection);
    await vi.waitFor(() => expect(usePhone.getState().limitWaits).toEqual([]));
  });
});
