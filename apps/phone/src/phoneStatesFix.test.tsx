import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Attention, Profile, Project, Session } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { Home } from './screens/Home';
import { UsageScreen } from './screens/Usage';
import { NO_SAFETY, setHome, usePhone } from './store';
import { putPr, usePrs } from './ship';
import { useV2 } from './v2';

const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = (id: string): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false } as Session);
const call = vi.fn(async (method: string): Promise<unknown> => (method === 'account.usage' ? [{ accountId: 'a', windows: [{ id: 'five_hour', percent: 40, resetsAt: Date.now() + 3_600_000 }], updatedAt: Date.now() }] : {}));
const conn = { call, retryNow: vi.fn() } as unknown as Connection;
const withConn = (ui: React.ReactElement) => render(<ConnContext.Provider value={conn}>{ui}</ConnContext.Provider>);

afterEach(() => { cleanup(); call.mockClear(); usePrs.setState({ byChat: {}, fixSentAt: {} }); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} }); });

describe('a failing-checks card says it once', () => {
  it('the headline is "Checks failing" and the chip is the number and the cross only; no request is made for the pull request', () => {
    const attention: Attention[] = [{ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 5_000, summary: 'Done' }];
    setHome({ projects: [project], sessions: [session('s1')], attention, profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false });
    putPr('s1', { pr: { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' } as never, checks: [{ name: 'build', bucket: 'fail' } as never], loaded: true });
    withConn(<Home />);
    const card = screen.getByTestId('needs-card');
    expect(within(card).getAllByText(PHONE_WEB.copy.needs.checks)).toHaveLength(1);
    const chip = within(card).getByTestId('pr-chip');
    expect(chip.textContent).toContain('#894');
    expect(chip.textContent).not.toContain(PHONE_WEB.copy.needs.checks);
    expect(call.mock.calls.filter(([m]) => m === 'pr.checks' || m === 'pr.status')).toHaveLength(0);
  });
});

describe('offline with nothing else waiting', () => {
  it('the Mac card stands alone (no Needs you heading over a count it cannot show) and does not promise lists that are not there', () => {
    setHome({ projects: [], sessions: [], attention: [], profiles: [] }, now);
    usePhone.setState({ conn: 'offline', loadedAt: now, fromCache: false, lastOnlineAt: now - 60_000 });
    withConn(<Home />);
    expect(screen.queryByText(PHONE_WEB.copy.needs.heading(1))).toBeNull();
    expect(screen.getByTestId('mac-card')).toBeTruthy();
    expect(screen.queryByTestId('lists-as-of')).toBeNull();
  });
});

describe('Usage names the account, not a sign-in method', () => {
  it('shows the account label only', () => {
    const profile = { id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription', env: {} } as unknown as Profile;
    setHome({ projects: [], sessions: [], attention: [], profiles: [profile] }, now);
    usePhone.setState({ conn: 'online' });
    useV2.setState({ usage: [{ accountId: 'a', windows: [{ id: 'five_hour', percent: 40, resetsAt: now + 3_600_000 }], updatedAt: now }] as never, usageAt: now });
    withConn(<UsageScreen />);
    expect(screen.getByTestId('usage-plan').textContent).toBe('Personal');
  });
});
