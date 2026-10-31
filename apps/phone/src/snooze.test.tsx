import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE, SNOOZE } from '@idx/protocol/config';
import type { Attention, Profile, Project, Session, Snooze } from '@idx/protocol/schemas';
import { ConnContext, loadHome } from './app';
import type { Connection } from './connection';
import { snoozeWhen } from './parts/ui';
import { Home } from './screens/Home';
import { ProjectScreen } from './screens/Project';
import { NO_SAFETY, badgeCount, splitSnoozed, usePhone } from './store';

/** IDX-698: the phone shows chats snoozed on the Mac, folded into one quiet row, and can Wake one. */
const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'personal', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const z = (sessionId: string, wakeAt: number | null = Date.now() + 3_600_000): Snooze => ({ sessionId, projectId: 'p1', wakeAt, since: 1 });
const att = (sessionId: string, kind: Attention['kind']): Attention => ({ sessionId, projectId: 'p1', kind, since: 1 });

afterEach(() => { cleanup(); window.location.hash = ''; });

describe('splitSnoozed', () => {
  const chats = [session('a'), session('b'), session('c'), session('d', { status: 'needs_you' })];
  it('moves snoozed chats out of the list, soonest wake first and "until it replies" last; a chat that needs you stays listed', () => {
    const snoozes = [z('b', null), z('c', 5), z('d', 7)];
    const { listed, snoozed } = splitSnoozed(chats, { snoozes, attention: [att('d', 'permission')] });
    expect(listed.map((x) => x.id)).toEqual(['a', 'd']);
    expect(snoozed.map((x) => x.chat.id)).toEqual(['c', 'b']);
  });
  it('nothing snoozed changes nothing', () => {
    expect(splitSnoozed(chats, { snoozes: [], attention: [] }).listed).toHaveLength(4);
  });
});

describe('the phone screens', () => {
  const host = (snoozes: Snooze[]) => {
    const call = vi.fn(async (method: string) => {
      if (method === 'snooze.list') return snoozes;
      if (method === 'project.list') return [project];
      if (method === 'session.list') return [session('a'), session('b')];
      if (method === 'attention.list') return [];
      if (method === 'profile.list') return [];
      if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: null, imported: true };
      return {};
    });
    return { call, conn: { call } as unknown as Connection };
  };
  const seed = (snoozes: Snooze[]) => usePhone.setState({ conn: 'online', projects: [project], sessions: { a: session('a'), b: session('b') }, attention: [], snoozes, chats: {}, safety: NO_SAFETY, profiles: [{ id: 'personal', provider: 'claude' }] as unknown as Profile[] });

  it('loadHome reads the Mac\'s snoozes, and an older Mac that does not know them leaves none', async () => {
    const h = host([z('b')]);
    await loadHome(h.conn);
    expect(usePhone.getState().snoozes.map((x) => x.sessionId)).toEqual(['b']);
    const old = { call: vi.fn(async (m: string) => { if (m === 'snooze.list') throw new Error('Method not found'); return h.call(m); }) };
    await loadHome(old as unknown as Connection);
    expect(usePhone.getState().snoozes).toEqual([]);
  });

  it('a project lists its live chats and one "N snoozed" row; opened, it says when each comes back and Wake asks the Mac', async () => {
    seed([z('b', null)]);
    const h = host([]);
    render(<ConnContext.Provider value={h.conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    const list = screen.getByTestId('chats');
    expect(within(list).getByText('Chat a')).toBeInTheDocument();
    expect(within(list).queryByText('Chat b')).toBeNull();
    const fold = screen.getByTestId('snoozed-row');
    expect(fold).toHaveTextContent(SNOOZE.copy.row(1));
    await userEvent.click(fold);
    const row = screen.getByTestId('snoozed-chat');
    expect(row).toHaveTextContent('Chat b');
    expect(row).toHaveTextContent(`${SNOOZE.copy.phoneState} · ${SNOOZE.copy.untilReply}`);
    await userEvent.click(within(row).getByTestId('snooze-wake'));
    expect(h.call).toHaveBeenCalledWith('snooze.wake', { sessionId: 'b' });
  });

  it('a project whose only chats are snoozed still shows the fold, not "no chats"', () => {
    seed([z('a'), z('b')]);
    render(<ConnContext.Provider value={host([]).conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    expect(screen.queryByText(PHONE_REMOTE.app.noChats)).toBeNull();
    expect(screen.getByTestId('snoozed-row')).toHaveTextContent(SNOOZE.copy.row(2));
  });

  it('Home folds snoozed chats with no project the same way', () => {
    usePhone.setState({ conn: 'online', projects: [{ ...project, id: 'q', quick: true } as Project], sessions: { a: session('a', { projectId: 'q' }), b: session('b', { projectId: 'q' }) }, attention: [], snoozes: [{ ...z('b'), projectId: 'q' }], chats: {}, safety: NO_SAFETY, profiles: [] });
    render(<ConnContext.Provider value={host([]).conn}><Home /></ConnContext.Provider>);
    expect(screen.getByTestId('snoozed-row')).toHaveTextContent(SNOOZE.copy.row(1));
  });

  it('when a snoozed chat comes back, the row is listed again and the fold goes', () => {
    seed([z('b')]);
    render(<ConnContext.Provider value={host([]).conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    expect(within(screen.getByTestId('chats')).queryByText('Chat b')).toBeNull();
    act(() => usePhone.setState({ snoozes: [] }));
    expect(within(screen.getByTestId('chats')).getByText('Chat b')).toBeInTheDocument();
    expect(screen.queryByTestId('snoozed-row')).toBeNull();
  });

  it('snoozeWhen says today as a time, later days with the day, and null as until it replies', () => {
    const now = new Date(2026, 9, 31, 10, 0).getTime();
    expect(snoozeWhen({ wakeAt: null }, now)).toBe(SNOOZE.copy.untilReply);
    expect(snoozeWhen({ wakeAt: new Date(2026, 9, 31, 18, 0).getTime() }, now)).toMatch(/^Until (18|0?6)/);
    expect(snoozeWhen({ wakeAt: new Date(2026, 10, 2, 9, 0).getTime() }, now)).toMatch(/^Until /);
  });
});

describe('badge', () => {
  it('a snoozed chat does not add to the Home Screen number', () => {
    const sessions = { a: session('a'), b: session('b') };
    expect(badgeCount({ sessions, projects: [project], attention: [att('a', 'done'), att('b', 'done')], snoozes: [z('b')] } as never)).toBe(1);
  });
});
