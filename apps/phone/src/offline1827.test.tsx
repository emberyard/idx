import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { Home } from './screens/Home';
import { TabBar } from './parts/TabBar';
import { NO_SAFETY, usePhone } from './store';

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, waiting: {}, loadedAt: null }); });
const wrap = (ui: React.ReactNode) => <ConnContext.Provider value={{ call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection}>{ui}</ConnContext.Provider>;
const item = { sessionId: 'gone', projectId: 'p1', kind: 'permission', since: 1, summary: 'x' };

describe('W-08 offline and unpaired', () => {
  it('offline with a count but no card to show: no Needs you heading, no badge, the Mac state alone', () => {
    usePhone.setState({ conn: 'offline', attention: [item] as never, sessions: {}, projects: [], loadedAt: 1 });
    render(wrap(<><Home /><TabBar current="home" /></>));
    expect(screen.getByTestId('mac-card').getAttribute('data-state')).toBe('offline');
    expect(screen.queryByTestId('needs-you')).toBeNull();
    expect(document.querySelector('.tab-count')).toBeNull();
    expect(screen.queryByText(/Needs you ·/)).toBeNull();
  });
  it('unpaired never shows a badge', () => {
    usePhone.setState({ conn: 'unpaired', attention: [item] as never, loadedAt: 1 });
    render(wrap(<TabBar current="home" />));
    expect(document.querySelector('.tab-count')).toBeNull();
  });
});
