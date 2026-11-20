import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Attention, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { Home } from './screens/Home';
import { SplitEmpty } from './screens/SplitEmpty';
import { setHome, usePhone } from './store';

/** IDX-1256: from 768 px wide the list stays on the left and the chosen screen opens on the right. */
const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false, ...over,
} as Session);
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const withConn = (ui: React.ReactElement) => render(<ConnContext.Provider value={conn}>{ui}</ConnContext.Provider>);
// The split follows the window width (IDX-1219's tablet rule, 768 px). test-setup puts jsdom at a phone's 390.
const wide = (on: boolean) => { Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: on ? 1024 : 390 }); };

beforeEach(() => { wide(true); });
afterEach(() => { cleanup(); wide(false); window.location.hash = ''; usePhone.setState({ conn: 'connecting', chats: {}, waiting: {} }); });

describe('the right pane before a chat is chosen', () => {
  it('offers the oldest chat that waits on you', () => {
    setHome({ projects: [project], sessions: [session('a', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: now - 1000 } as Attention], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    withConn(<SplitEmpty />);
    expect(screen.getByTestId('open-oldest')).toBeInTheDocument();
  });
  it('never says nothing needs you while the Mac is not reachable', () => {
    setHome({ projects: [project], sessions: [], attention: [], profiles: [] }, now);
    usePhone.setState({ conn: 'offline', loadedAt: now, fromCache: true });
    withConn(<SplitEmpty />);
    expect(screen.getByTestId('split-empty').textContent).not.toContain(PHONE_REMOTE.app.nothingNeedsYou);
  });
  it('a phone removed on the Mac is told to pair again, not offered chats', () => {
    setHome({ projects: [project], sessions: [session('a', { status: 'needs_you' })], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'permission', since: now - 1000 } as Attention], profiles: [] }, now);
    usePhone.setState({ conn: 'unpaired' });
    withConn(<SplitEmpty />);
    expect(screen.getByTestId('split-pair-again')).toHaveAttribute('href', '/pair');
    expect(screen.queryByTestId('open-oldest')).toBeNull();
    expect(screen.getByText(PHONE_WEB.copy.mac.unpairedHelp)).toBeInTheDocument();
  });
});

describe('the list beside an open chat', () => {
  it('marks the open chat and keeps the others plain', () => {
    setHome({ projects: [project], sessions: [session('a'), session('b')], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'done', since: now - 1000 } as Attention, { sessionId: 'b', projectId: 'p1', kind: 'done', since: now - 2000 } as Attention], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    window.location.hash = '#/c/b';
    withConn(<Home />);
    const rows = screen.getAllByTestId('done-row');
    expect(rows.filter((r) => r.getAttribute('aria-current') === 'page').map((r) => r.getAttribute('href'))).toEqual(['#/c/b']);
  });
  it('on a phone nothing is marked: a chat opens on its own screen', () => {
    wide(false);
    setHome({ projects: [project], sessions: [session('a')], attention: [{ sessionId: 'a', projectId: 'p1', kind: 'done', since: now - 1000 } as Attention], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    window.location.hash = '#/c/a';
    withConn(<Home />);
    expect(screen.getAllByTestId('done-row').some((r) => r.hasAttribute('aria-current'))).toBe(false);
  });
});
