import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '#config';
import type { AccountUsage, Profile } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { resetUsageAnnouncements, useAccountMeta } from './meta';
import { useSignIn } from './signin';
import { UsageWarning } from './UsageWarning';

const FUTURE = Date.now() + 3 * 3_600_000;
const usage = (id: string, five: number, week: number): AccountUsage => ({
  accountId: id, current: 'five_hour', status: five >= ACCOUNTS.usage.warnAtPercent ? 'allowed_warning' : 'allowed', updatedAt: 1,
  windows: [{ id: 'five_hour', percent: five, resetsAt: FUTURE }, { id: 'seven_day', percent: week, resetsAt: FUTURE }],
});

function host(extra: Record<string, (p: never) => unknown> = {}) {
  const list: Profile[] = [
    makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
    makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  ];
  return {
    list,
    client: createFakeHost({
      'profile.list': () => list,
      'secrets.status': () => ({ state: 'keychain', sealed: false, keyRequested: false }),
      'account.status': (p: { id: string }) => (p.id === 'personal'
        ? { id: 'personal', state: 'signed-in', detail: 'Claude Max · me@example.com', checkedAt: 1, details: { plan: 'Max', email: 'me@example.com' } }
        : { id: p.id, state: 'not-signed-in', checkedAt: 1 }),
      'account.update': (p: { id: string; label?: string }) => {
        const a = list.find((x) => x.id === p.id)!;
        if (p.label) a.label = p.label;
        return a;
      },
      'account.usage': () => [usage('personal', 42, 61)],
      'account.details': () => [],
      'account.create': (p: { kind: Profile['kind']; label: string; config?: Record<string, string> }) => {
        const made = makeProfile({ id: 'c1', label: p.label, kind: p.kind, metered: p.config?.endpointMode !== 'local', config: { ...p.config, authToken: '••••' } });
        list.push(made);
        return made;
      },
      'account.checkEndpoint': () => ({ ok: true, url: 'http://localhost:11434/api/tags', models: ['qwen3-coder:latest', 'gpt-oss:20b'], detail: 'Reachable · 2 models listed' }),
      ...extra,
    } as never),
  };
}
const open = (client: ReturnType<typeof createFakeHost>) => renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });

afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); useSignIn.setState({ byAccount: {} }); });

describe('ticket 78: Settings ▸ Accounts polish', () => {
  it('renames a built-in account in place; the plan auto label stays as the subtitle; the usage meter shows each window', async () => {
    const { client } = host();
    const { user } = open(client);
    const row = (await screen.findByText('Personal', { selector: '[data-testid="account-name"]' })).closest('[data-account]') as HTMLElement;
    expect(await within(row).findByTestId('account-auto-label')).toHaveTextContent('Claude · Max · me@example.com');
    expect(await within(row).findByRole('meter', { name: '5-hour window usage' })).toHaveAttribute('aria-valuenow', '42');
    expect(within(row).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('aria-valuenow', '61');
    expect(within(row).getByTestId('usage-asof')).toHaveTextContent(/^As last reported at /); // ticket 198
    await user.click(within(row).getByRole('button', { name: 'Personal: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = within(row).getByRole('textbox', { name: 'Rename Personal' });
    await user.clear(field);
    await user.type(field, 'Personal Max 20x{Enter}');
    expect(client.calls).toContainEqual({ method: 'account.update', params: { id: 'personal', label: 'Personal Max 20x' } });
  });

  it('a signed-in account shows "Signed in" with Switch account / Sign out (the CLI\'s own logout); a signed-out one shows Sign in', async () => {
    const { client } = host();
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1' } });
    const signedIn = await screen.findByRole('button', { name: 'Personal: more' });
    expect(screen.queryByRole('button', { name: 'Sign in Personal' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Sign in Gemini' })).toBeInTheDocument();
    await user.click(signedIn);
    expect(await screen.findByRole('menuitem', { name: /Switch account/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }));
    // ticket 274: the sign-out runs in a terminal inside the row (Settings hides the project panel), not in a hidden tab.
    await waitFor(() => expect(useSignIn.getState().byAccount.personal).toMatchObject({ mode: 'logout', phase: 'running' }));
    expect(await screen.findByTestId('signin-panel')).toBeInTheDocument();
  });

  it('adds a custom endpoint from the Ollama preset: Check lists the served models, "Use these" fills Models, Local is not metered', async () => {
    const { client } = host();
    const { user } = open(client);
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an account' });
    await user.click(within(dialog).getByRole('radio', { name: /^Cloud or enterprise/ }));
    await user.click(within(dialog).getByRole('radio', { name: /Your own gateway/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'Ollama (local)' }));
    expect(within(dialog).getByText(/Ollama 0\.14 or later/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Base URL')).toHaveValue('http://localhost:11434');
    expect(within(dialog).getByRole('radio', { name: 'Local (free)' })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Authorization: Bearer' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Check' }));
    expect(await within(dialog).findByTestId('endpoint-check')).toHaveTextContent('Reachable · 2 models listed');
    expect(client.calls).toContainEqual({ method: 'account.checkEndpoint', params: { baseUrl: 'http://localhost:11434', authToken: 'ollama', authHeader: 'bearer' } });
    await user.click(within(dialog).getByRole('button', { name: 'Use these' }));
    expect(within(dialog).getByLabelText('Models')).toHaveValue('qwen3-coder:latest, gpt-oss:20b');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(client.calls).toContainEqual({ method: 'account.create', params: { kind: 'claude-custom', label: 'Custom endpoint (gateway / local models)', config: {
      baseUrl: 'http://localhost:11434', authToken: 'ollama', endpointMode: 'local', authHeader: 'bearer', models: 'qwen3-coder:latest, gpt-oss:20b',
    } } });
  });
});

describe('ticket 198: accounts with no plan limit say why in one line', () => {
  it('a per-token Claude account shows the reason instead of usage bars', async () => {
    const { client, list } = host({ 'account.status': (p: { id: string }) => ({ id: p.id, state: 'configured', checkedAt: 1 }) as never });
    list.push(makeProfile({ id: 'k', label: 'Work key', kind: 'claude-api-key', metered: true }));
    open(client);
    const row = (await screen.findByText('Work key', { selector: '[data-testid="account-name"]' })).closest('[data-account]') as HTMLElement;
    expect(await within(row).findByTestId('usage-style-note')).toHaveTextContent(/Pay per token/);
    expect(within(row).queryByTestId('usage-meter')).toBeNull();
  });
});

describe('ticket 78: the calm usage warning near the composer', () => {
  it('appears when a window first crosses 80% while the chat is open, with the reset time, and not below', () => {
    resetUsageAnnouncements();
    const s = makeSession({ id: 's1', profileId: 'personal' });
    const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
    useAccountMeta.setState({ usage: { personal: usage('personal', 79, 50) } });
    renderWithIdx(<UsageWarning profileId="personal" sessionId="s1" />, { state: { sessions: { s1: s }, profiles } });
    expect(screen.queryByTestId('usage-warning')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: usage('personal', 84, 50) } }));
    // Spend alerts left Labs and stay on, so a window that runs out before its reset uses the pace line.
    expect(screen.getByTestId('usage-warning')).toHaveTextContent(/Personal: 5-hour 16% left\. At this pace it runs out ~.+?, before the .+ reset\./);
    // ticket 81: the weekly window reads as a plain phrase. A further rise does not invent a second line.
    act(() => useAccountMeta.setState({ usage: { personal: usage('personal', 10, 90) } }));
    expect(screen.getAllByTestId('usage-warning')).toHaveLength(1);
    expect(screen.getByTestId('usage-warning')).toHaveTextContent(/Approaching your weekly limit/);
  });

  it('uses the account reading, not the percent frozen in an older notice (ticket 754)', () => {
    resetUsageAnnouncements();
    const s = makeSession({ id: 's1', profileId: 'personal' });
    const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
    const limit = makeMessage({ id: 'l1', sessionId: 's1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'Approaching your 5-hour limit · 86% used', limitStatus: 'allowed_warning', resetsAt: FUTURE, tone: 'warning' }] });
    useAccountMeta.setState({ usage: { personal: usage('personal', 70, 40) } });
    renderWithIdx(<UsageWarning profileId="personal" sessionId="s1" />, { state: { sessions: { s1: s }, profiles, messages: { s1: [limit] } } });
    expect(screen.queryByTestId('usage-warning')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: usage('personal', 96, 50) } }));
    expect(screen.getAllByTestId('usage-warning')).toHaveLength(1);
    expect(screen.getByTestId('usage-warning')).toHaveTextContent(/Personal: 5-hour 4% left\. At this pace it runs out/);
    expect(screen.getByTestId('usage-warning')).not.toHaveTextContent('86%');
    expect(screen.getByTestId('usage-warning')).not.toHaveTextContent('Personal has used');
  });
});

describe('IDX-1688: gateway address on a Claude subscription account', () => {
  it('lives under Advanced in Edit, saves with the account, and Check says Reachable or Not reachable', async () => {
    const answers = [{ ok: true, url: 'https://gw.example.com', status: 200, detail: 'Reachable (HTTP 200)' }, { ok: false, url: 'https://gw.example.com', detail: 'Not reachable (timed out)' }];
    const { client, list } = host({ 'account.checkGateway': (() => answers.shift()) as never });
    list.push(makeProfile({ id: 'sub', label: 'Work sub', kind: 'claude-subscription' }));
    const { user } = open(client);
    await user.click(await screen.findByRole('button', { name: 'Work sub: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Work sub' });
    expect(within(dialog).queryByLabelText(ACCOUNTS.gateway.copy.label)).toBeNull(); // hidden until Advanced
    await user.click(within(dialog).getByText('Advanced…'));
    const field = within(dialog).getByLabelText(ACCOUNTS.gateway.copy.label);
    expect(within(dialog).getByText(ACCOUNTS.gateway.copy.hint)).toBeInTheDocument();
    await user.type(field, 'https://gw.example.com');
    await user.click(within(dialog).getByRole('button', { name: ACCOUNTS.gateway.copy.check }));
    expect(await within(dialog).findByTestId('gateway-check-result')).toHaveTextContent('Reachable (HTTP 200)');
    expect(client.calls).toContainEqual({ method: 'account.checkGateway', params: { url: 'https://gw.example.com' } });
    await user.click(within(dialog).getByRole('button', { name: ACCOUNTS.gateway.copy.check }));
    await waitFor(() => expect(within(dialog).getByTestId('gateway-check-result')).toHaveTextContent('Not reachable'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'account.update', params: { id: 'sub', config: { gatewayUrl: 'https://gw.example.com' } } }));
  });
});
