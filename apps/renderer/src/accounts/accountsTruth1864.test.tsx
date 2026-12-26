import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNTS, MODEL_SWITCHER } from '#config';
import type { AccountStatus, AccountUsage } from '../host/rpc';
import { AccountChip } from '../composer/switcher/AccountChip';
import { roomyAccount, switchAccount } from '../composer/switcher/switcherModel';
import { setPreloadForTests } from '../host/preload';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLimitReminders } from './limit';
import { useAccountMeta } from './meta';

const DAY = 86_400_000;
const C = MODEL_SWITCHER.copy.account;
const main = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const second = makeProfile({ id: 'second', label: 'Second', kind: 'claude-subscription' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const usage = (accountId: string, windows: AccountUsage['windows'], extra: Partial<AccountUsage> = {}): AccountUsage => ({ accountId, windows, updatedAt: Date.now(), ...extra });
const out: AccountStatus = { id: 'second', state: 'not-signed-in', checkedAt: Date.now() };
const when = () => '';

beforeEach(() => act(() => { useAccountMeta.setState({ usage: {}, details: {}, status: {}, loaded: true }); useLimitReminders.setState({ at: {}, reminders: {} }); }));

describe('ticket 1864 (renderer)', () => {
  it('1: the suggested account is never signed out, refused, failed or known only from an old reading', () => {
    const now = Date.now();
    const cur = switchAccount(main, undefined, now, when);
    const good = switchAccount(work, usage('work', [{ id: 'five_hour', percent: 40 }]), now, when);
    const fresh = usage('second', [{ id: 'five_hour', percent: 0 }]);
    const bad = [
      switchAccount(second, fresh, now, when, undefined, out),
      switchAccount(second, { ...fresh, check: { at: now, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'cli_refused', message: 'no' } } }, now, when),
      switchAccount(second, { ...fresh, check: { at: now, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'timeout', message: 'no' } } }, now, when),
      switchAccount(second, usage('second', [{ id: 'five_hour', percent: 0, at: now - 25 * DAY }], { updatedAt: now - 25 * DAY }), now, when),
    ];
    for (const b of bad) {
      expect(roomyAccount([cur, b, good], cur)?.id).toBe('work');
      expect(roomyAccount([cur, b], cur)).toBeNull();
    }
  });

  it('1: the signed-out row says Signed out, shows no figure and has Sign in', async () => {
    useAccountMeta.setState({ usage: { second: usage('second', [{ id: 'five_hour', percent: 0 }]) }, status: { second: out } });
    const state = {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [main, second],
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal' }) },
    } as never;
    const { user } = renderWithIdx(<AccountChip scope="s1" />, { client: createFakeHost({}), state });
    await user.click(screen.getByRole('button', { name: /^Account:/ }));
    const menu = await screen.findByRole('radiogroup', { name: C.menuLabel });
    const row = within(menu).getByRole('radio', { name: /^Second/ });
    expect(row.textContent).toContain(C.signedOut);
    expect(row.textContent).not.toContain('left');
    expect(within(menu).getByTestId('account-sign-in')).toHaveTextContent(ACCOUNTS.copy.signIn);
  });

  it('10: "tell me" is told at once when a reading shows room before the reset, and only once', () => {
    const set = vi.fn(async () => true);
    setPreloadForTests({ setReminder: set } as never);
    const resetsAt = Date.now() + DAY;
    useAccountMeta.setState({ usage: { second: usage('second', [{ id: 'five_hour', percent: 100, status: 'rejected', statusAt: 1, resetsAt }]) } });
    useLimitReminders.getState().mark('limit:second', resetsAt, { key: 'limit:second', at: resetsAt, title: 't', body: 'b', projectId: 'p1', sessionId: 's1' });
    const free = usage('second', [{ id: 'five_hour', percent: 0, at: Date.now(), resetsAt: resetsAt + DAY }]);
    act(() => useAccountMeta.setState({ usage: { second: free } }));
    act(() => useAccountMeta.setState({ usage: { second: { ...free } } }));
    expect(set).toHaveBeenCalledTimes(1);
    expect((set.mock.calls[0] as unknown as [{ at: number }])[0].at).toBeLessThan(resetsAt);
    expect(useLimitReminders.getState().at).toEqual({});
  });
});
