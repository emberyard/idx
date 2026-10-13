import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '#config';
import { ProfilePicker } from '../composer/Pickers';
import { LimitBanner } from '../chat/ChatStatus';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { profileForProject, rememberProfile } from '../store/profiles';
import type { Message, Profile } from '../host/rpc';
import { AccountChip } from './AccountChip';
import { useAccountMeta } from './meta';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { HomeAccounts } from './HomeAccounts';

const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription', folder: '/d/accounts/work/claude' });
const bedrock = makeProfile({ id: 'aws', label: 'AWS', kind: 'claude-bedrock', metered: true, consentedProjects: [] });
const PROJECT = '11111111-1111-4111-8111-111111111111';

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('ticket 68: a metered account is never picked on its own', () => {
  it('profileForProject skips metered accounts even when they were the last used, here or anywhere', () => {
    rememberProfile(PROJECT, 'aws');
    expect(profileForProject([personal, work, bedrock], PROJECT)).toBe('personal');
    expect(profileForProject([bedrock], PROJECT)).toBeNull(); // no fallback to a metered account, ever
    rememberProfile(PROJECT, 'work');
    expect(profileForProject([personal, work, bedrock], PROJECT)).toBe('work');
  });

  it('picking a metered account asks once for this project (account.consent), then selects it; Cancel changes nothing', async () => {
    const client = createFakeHost({ 'account.consent': (p) => ({ ...bedrock, consentedProjects: [p.projectId] }) });
    const { user, store } = renderWithIdx(<ProfilePicker />, {
      client, state: { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, work, bedrock], draft: { model: null, mode: 'ask', profileId: 'personal' } },
    });
    await user.click(screen.getByRole('button', { name: 'Account: Personal' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /AWS/ })).toHaveTextContent(ACCOUNTS.copy.meteredBadge);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /AWS/ }));
    const dialog = await screen.findByRole('dialog', { name: ACCOUNTS.copy.meteredTitle('AWS') });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(store.getState().draft.profileId).toBe('personal');
    expect(client.calls.some((c) => c.method === 'account.consent')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Account: Personal' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /AWS/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: ACCOUNTS.copy.meteredConfirm }));
    expect(client.calls).toContainEqual({ method: 'account.consent', params: { id: 'aws', projectId: PROJECT } });
    await waitFor(() => expect(store.getState().draft.profileId).toBe('aws'));
    expect(screen.getByRole('button', { name: 'Account: AWS' })).toHaveAttribute('data-metered', 'true');
  });

  it('on Home (no project) the confirm rides on the quick chat (meteredConsent) instead of a stored consent', async () => {
    const { user, store } = renderWithIdx(<ProfilePicker />, { state: { activeProjectId: null, profiles: [personal, bedrock], draft: { model: null, mode: 'ask', profileId: 'personal' } } });
    await user.click(screen.getByRole('button', { name: 'Account: Personal' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /AWS/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: ACCOUNTS.copy.meteredConfirm }));
    await waitFor(() => expect(store.getState().draft).toMatchObject({ profileId: 'aws', consentFor: 'aws' }));
  });

  it('a Home confirm is used by one quick chat only (sent as meteredConsent, then cleared)', async () => {
    const project = makeProject({ id: PROJECT });
    const client = createFakeHost({ 'session.quickStart': () => ({ project, session: makeSession({ projectId: PROJECT, profileId: 'aws' }) }) });
    const store = createIdxStore('w1', { activeProjectId: null, profiles: [personal, bedrock], draft: { model: null, mode: 'ask', profileId: 'aws', consentFor: 'aws' } });
    const actions = createActions(client, store);
    await actions.newChat('hello');
    expect(client.calls.find((c) => c.method === 'session.quickStart')?.params).toMatchObject({ profileId: 'aws', meteredConsent: true });
    expect(store.getState().draft.consentFor).toBeNull();
  });
});

describe('ticket 68: account in the chat header, on Home, and on a usage limit', () => {
  const limitMsg = (): Message => makeMessage({ id: 'l1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · 5-hour limit', limitStatus: 'rejected', resetsAt: Date.now() + 3_600_000, tone: 'error' }] });

  it('the header chip is quiet for a zero-setup user and names the account once there are others', () => {
    const s = makeSession({ id: 's1', profileId: 'personal' });
    const { store } = renderWithIdx(<AccountChip sessionId="s1" />, { state: { sessions: { s1: s }, profiles: [personal, makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })] } });
    expect(screen.queryByTestId('account-chip')).toBeNull();
    act(() => store.setState({ profiles: [personal, work, bedrock] as Profile[], sessions: { s1: { ...s, profileId: 'aws' } } }));
    expect(screen.getByTestId('account-chip')).toHaveTextContent('AWS');
    expect(screen.getByTestId('account-chip')).toHaveAttribute('data-metered', 'true');
  });

  it('ticket 78: the header chip shows name plus the plan the CLI reported, even for a zero-setup user', () => {
    useAccountMeta.setState({ details: { personal: { plan: 'Max', email: 'me@example.com' } }, usage: {} });
    const s = makeSession({ id: 's1', profileId: 'personal' });
    renderWithIdx(<AccountChip sessionId="s1" />, { state: { sessions: { s1: s }, profiles: [{ ...personal, label: 'Personal Max 20x' }] } });
    expect(screen.getByTestId('account-chip')).toHaveTextContent('Personal Max 20x');
    expect(screen.getByTestId('account-chip-plan')).toHaveTextContent('Max');
    useAccountMeta.setState({ details: {}, usage: {} });
  });

  it('Home lists added accounts with their status; a signed-out one offers its own Sign in (account-login terminal)', async () => {
    const client = createFakeHost({
      'account.status': (p) => ({ id: p.id, state: p.id === 'work' ? 'not-signed-in' : 'configured', checkedAt: 1 }),
      'project.createSandbox': () => makeProject({ id: PROJECT }),
    });
    const { user, store } = renderWithIdx(<HomeAccounts />, { client, state: { profiles: [personal, work, bedrock] } });
    const list = await screen.findByRole('list', { name: 'Accounts' });
    expect(within(list).queryByText('Personal')).toBeNull(); // the built-in one is the pre-flight's job
    expect(await within(list).findByText(ACCOUNTS.copy.notSignedIn)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(store.getState().terminals[PROJECT]?.at(-1)?.launch).toEqual({ type: 'account-login', accountId: 'work' }));
  });

  it('a usage limit offers "Continue with another account…" (same CLI only); picking one calls session.setAccount', async () => {
    const s = makeSession({ id: 's1', profileId: 'personal', projectId: PROJECT });
    const gem = makeProfile({ id: 'g', label: 'G', provider: 'gemini', kind: 'gemini-api-key', metered: true });
    const client = createFakeHost({ 'session.setAccount': (p) => ({ ...s, profileId: p.profileId }) });
    const { user, store } = renderWithIdx(<LimitBanner sessionId="s1" />, {
      client, state: { sessions: { s1: s }, profiles: [personal, work, bedrock, gem], messages: { s1: [limitMsg()] } },
    });
    const banner = await screen.findByTestId('limit-banner');
    await user.click(within(banner).getByRole('button', { name: new RegExp(ACCOUNTS.copy.continueWith) }));
    expect(screen.queryByRole('menuitem', { name: /^G\b/ })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: /Work/ }));
    expect(client.calls).toContainEqual({ method: 'session.setAccount', params: { sessionId: 's1', profileId: 'work' } });
    await waitFor(() => expect(store.getState().sessions.s1?.profileId).toBe('work'));
  });
});

describe('ticket 76: many accounts', () => {
  it('Home shows a few added accounts and "Show all N"', async () => {
    const many = Array.from({ length: 50 }, (_, i) => makeProfile({ id: `acc${i}`, label: `Account ${i}`, kind: 'claude-subscription' }));
    const client = createFakeHost({ 'account.status': (p) => ({ id: p.id, state: 'configured', checkedAt: 1 }) });
    const { user } = renderWithIdx(<HomeAccounts />, { client, state: { profiles: [personal, ...many] } });
    const list = await screen.findByRole('list', { name: 'Accounts' });
    expect(within(list).getAllByRole('listitem').length).toBeLessThan(10);
    await user.click(screen.getByRole('button', { name: 'Show all 50 accounts' }));
    expect(within(screen.getByRole('list', { name: 'Accounts' })).getAllByRole('listitem')).toHaveLength(50);
  });
});
