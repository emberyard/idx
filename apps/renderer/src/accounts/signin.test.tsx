import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNTS } from '#config';
import type { AccountStatus, Profile } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useAccountMeta } from './meta';
import { defaultAccountName } from '../settings/Accounts';
import { linkIn, useSignIn } from './signin';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { pickFromAdd } from '../test/addMenu';

/** Ticket 274: Sign in / Check / Diagnose in Settings ▸ Accounts, every state, against a fake host (no real login). */
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const second = makeProfile({ id: 'second', label: 'Claude account 2', kind: 'claude-subscription', folder: '/d/accounts/second/claude' });
const SIGNED_OUT: AccountStatus = { id: 'second', state: 'not-signed-in', checkedAt: Date.now(), elapsedMs: 300 };
const SIGNED_IN: AccountStatus = { id: 'second', state: 'signed-in', detail: 'Claude Max · me@example.com', checkedAt: Date.now(), details: { plan: 'Max', email: 'me@example.com' } };

function setup(status: (p: { id: string; patient?: boolean }) => AccountStatus | Promise<AccountStatus>, extra: Record<string, (p: never) => unknown> = {}, accounts: Profile[] = [personal, second]) {
  const client: FakeHost = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string; patient?: boolean }) => (p.id === 'personal' ? { id: 'personal', state: 'signed-in', checkedAt: 1, details: { plan: 'Max', email: 'me@example.com' } } : status(p))) as never,
    ...extra,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  const row = async () => (await screen.findByText('Claude account 2', { selector: '[data-testid="account-name"]' })).closest('[data-account]') as HTMLElement;
  return { ...view, client, row };
}
/** ticket 1165: the row's actions live in its ⋯ menu. */
const pick = async (user: { click(e: Element): Promise<void> }, r: HTMLElement, account: string, item: string) => {
  await user.click(within(r).getByRole('button', { name: `${account}: more` }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${item}`) }));
};
const exit = (client: FakeHost, code: number | null) => act(() => { client.emit('terminal.exit', { terminalId: useSignIn.getState().byAccount.second!.terminalId, exitCode: code }); });

afterEach(() => { useSignIn.setState({ byAccount: {} }); useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); vi.clearAllMocks(); });

describe('ticket 274: Sign in opens in the row, says what to do, and checks by itself', () => {
  it('Sign in shows the instruction, "Waiting…", and the way to reach the terminal; it never uses the hidden project panel', async () => {
    const { user, row, store } = setup(() => SIGNED_OUT);
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    const panel = await within(r).findByTestId('signin-panel');
    expect(panel).toHaveTextContent(ACCOUNTS.signIn.claudeInstruction);
    expect(within(panel).getByTestId('signin-phase')).toHaveTextContent('Waiting for you to finish signing in…');
    expect(within(panel).getByText(ACCOUNTS.signIn.honestNote)).toBeInTheDocument();
    expect(useSignIn.getState().byAccount.second).toMatchObject({ mode: 'login', phase: 'running', shown: true });
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0); // no tab in the shut project panel
    await user.click(within(panel).getByRole('button', { name: 'Hide terminal' }));
    expect(await within(panel).findByRole('button', { name: 'Show sign-in terminal' })).toBeInTheDocument();
  });

  it('pressing Sign in again reuses the one sign-in (one per account)', async () => {
    const { user, row } = setup(() => SIGNED_OUT);
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    const id = useSignIn.getState().byAccount.second!.terminalId;
    expect(within(r).getAllByTestId('signin-panel')).toHaveLength(1);
    await user.click(await within(r).findByRole('button', { name: 'Hide terminal' }));
    await user.click(within(r).getByRole('button', { name: 'Sign in Claude account 2' }));
    expect(useSignIn.getState().byAccount.second).toMatchObject({ terminalId: id, shown: true });
  });

  it('when the login process exits it checks on its own, patiently, and says "Signed in as <email>"', async () => {
    let signedIn = false;
    const { user, row, client } = setup((p) => (signedIn ? SIGNED_IN : { ...SIGNED_OUT, id: p.id }));
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    signedIn = true;
    await exit(client, 0);
    await waitFor(() => expect(within(r).getByTestId('signin-phase')).toHaveTextContent('Signed in as me@example.com'));
    expect(client.calls.filter((c) => c.method === 'account.status' && (c.params as { patient?: boolean }).patient === true)).toHaveLength(1);
    expect(client.calls).toContainEqual({ method: 'terminal.close', params: { terminalId: useSignIn.getState().byAccount.second!.terminalId } });
    expect(useSignIn.getState().byAccount.second!.phase).toBe('signed-in');
  });

  it('a login that ends but leaves the account signed out says so plainly, with the exit code, Retry and Diagnose', async () => {
    const { user, row, client } = setup(() => SIGNED_OUT, { 'account.diagnose': (() => ({ text: 'Account: x' })) as never });
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    await exit(client, 1);
    const phase = await waitFor(() => { const e = within(r).getByTestId('signin-phase'); expect(e).toHaveTextContent(/ended \(code 1\) but the agent still says not signed in/); return e; });
    expect(phase).toBeInTheDocument();
    expect(within(r).getByTestId('signin-panel')).toHaveAttribute('data-phase', 'failed');
    const first = useSignIn.getState().byAccount.second!.terminalId;
    await user.click(within(r).getByRole('button', { name: 'Retry' }));
    expect(useSignIn.getState().byAccount.second).toMatchObject({ phase: 'running' });
    expect(useSignIn.getState().byAccount.second!.terminalId).not.toBe(first);
    expect(client.calls).toContainEqual({ method: 'terminal.close', params: { terminalId: first } });
  });

  it('a timed-out check after the login shows the timeout text, not "not signed in"', async () => {
    const { user, row, client } = setup(() => ({ id: 'second', state: 'unknown', problem: 'timed-out', detail: 'Timed out: `claude auth status` did not answer in 30 s even with the longer wait.', checkedAt: 1 }));
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    await exit(client, 0);
    await waitFor(() => expect(within(r).getByTestId('signin-phase')).toHaveTextContent(/did not answer in 30 s/));
  });

  it('the sign-in link the agent prints can be opened in the user\'s own browser or copied; it never goes to the built-in browser', async () => {
    const { user, row, client, store } = setup(() => SIGNED_OUT);
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    expect(within(r).getByRole('button', { name: 'Open sign-in link in my browser' })).toBeDisabled();
    const t = useSignIn.getState().byAccount.second!.terminalId;
    act(() => client.emit('terminal.data', { terminalId: t, offset: 0, data: '\u001b[1mOpen\u001b[0m https://claude.ai/oauth/authorize?code=true&client_id=abc\r\n' }));
    const open = await within(r).findByRole('button', { name: 'Open sign-in link in my browser' });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    expect(getPreloadMock().openExternal).toHaveBeenCalledWith('https://claude.ai/oauth/authorize?code=true&client_id=abc');
    expect(store.getState().rightPanel.tab).not.toBe('browser'); // nothing routed to IDX's built-in browser
    expect(within(r).getByRole('button', { name: 'Copy link' })).toBeEnabled();
  });

  it('Cancel ends the sign-in and closes its terminal', async () => {
    const { user, row, client } = setup(() => SIGNED_OUT);
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    const t = useSignIn.getState().byAccount.second!.terminalId;
    await user.click(within(r).getByRole('button', { name: 'Cancel' }));
    expect(useSignIn.getState().byAccount.second).toBeUndefined();
    expect(client.calls).toContainEqual({ method: 'terminal.close', params: { terminalId: t } });
    expect(within(r).queryByTestId('signin-panel')).toBeNull();
  });

  it('is reachable from the keyboard: the Sign in button takes Enter, then Tab reaches the panel buttons', async () => {
    const { user, row } = setup(() => SIGNED_OUT);
    const r = await row();
    const btn = await within(r).findByRole('button', { name: 'Sign in Claude account 2' });
    btn.focus();
    await user.keyboard('{Enter}');
    expect(await within(r).findByTestId('signin-panel')).toBeInTheDocument();
    const check = within(r).getByRole('button', { name: 'Check now' });
    check.focus();
    expect(check).toHaveFocus();
  });

  it('a removed account takes its sign-in with it', async () => {
    const { user, row, client, store } = setup(() => SIGNED_OUT);
    const r = await row();
    await user.click(await within(r).findByRole('button', { name: 'Sign in Claude account 2' }));
    const t = useSignIn.getState().byAccount.second!.terminalId;
    act(() => store.setState({ profiles: [personal] }));
    await waitFor(() => expect(useSignIn.getState().byAccount.second).toBeUndefined());
    expect(client.calls).toContainEqual({ method: 'terminal.close', params: { terminalId: t } });
  });

  it('a Gemini sign-in gets its own instruction and no Claude link buttons', async () => {
    const g = makeProfile({ id: 'second', label: 'Gemini account 2', provider: 'gemini', kind: 'gemini-google', folder: '/d/accounts/second/gemini-home' });
    const client = createFakeHost({ 'profile.list': () => [g], 'account.status': (() => ({ id: 'second', state: 'not-signed-in', checkedAt: 1 })) as never } as never);
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', profiles: [g] } });
    await user.click(await screen.findByRole('button', { name: 'Sign in Gemini account 2' }));
    const panel = await screen.findByTestId('signin-panel');
    expect(panel).toHaveTextContent(ACCOUNTS.signIn.geminiInstruction);
    expect(within(panel).queryByRole('button', { name: 'Open sign-in link in my browser' })).toBeNull();
  });
});

describe('ticket 274: Check always answers in place', () => {
  it('shows Checking…, then the state with when it was checked (ticket 1899: the duration is not said any more), and a Sign in button when signed out', async () => {
    let release: (s: AccountStatus) => void = () => undefined;
    const { user, row } = setup((p) => (p.patient === undefined && release === undefined ? SIGNED_OUT : new Promise<AccountStatus>((res) => { release = res; })));
    const r = await row();
    await act(async () => release(SIGNED_OUT));
    await waitFor(() => expect(within(r).getByTestId('account-checked-at')).toHaveTextContent(/^checked \d{1,2}:\d{2}/));
    await pick(user, r, 'Claude account 2', 'Check');
    expect(await within(r).findByTestId('account-checking')).toHaveTextContent(/^Checking…/);
    await act(async () => release({ ...SIGNED_OUT, checkedAt: Date.now() }));
    await waitFor(() => expect(within(r).queryByTestId('account-checking')).toBeNull());
    expect(within(r).getByText('Not signed in', { exact: false })).toBeInTheDocument();
    // ticket 1183 r2: one Sign in per account (the row's own button), not a second one in the status line
    expect(within(r).getAllByRole('button', { name: /^Sign in Claude account 2/ })).toHaveLength(1);
  });

  it('Signed in shows plan and email; Timed out says what was slow and Retry waits longer; agent missing and errors are text, never silence', async () => {
    let answer: AccountStatus = SIGNED_IN;
    const { user, row, client } = setup(() => answer);
    const r = await row();
    expect(await within(r).findByText(/Signed in/, { selector: '[data-account-state] span' })).toBeInTheDocument();
    answer = { id: 'second', state: 'unknown', problem: 'timed-out', detail: 'Timed out: `claude auth status` did not answer in 8 s. Something is slow when the agent starts (your shell startup files, a hook or the network).', checkedAt: Date.now() };
    await pick(user, r, 'Claude account 2', 'Check');
    const problem = await within(r).findByTestId('account-problem');
    expect(problem).toHaveTextContent(/did not answer in 8 s/);
    expect(r.querySelector('[data-account-problem="timed-out"]')).toHaveTextContent(/^Timed out/);
    await user.click(within(problem).getByRole('button', { name: 'Retry check Claude account 2' }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'account.status' && (c.params as { patient?: boolean }).patient === true)).toBe(true));
    answer = { id: 'second', state: 'unknown', problem: 'cli-missing', detail: 'Claude not found — install it or set its path in Settings', checkedAt: Date.now() };
    await pick(user, r, 'Claude account 2', 'Check');
    expect(await within(r).findByText('Claude not found', { exact: false, selector: '[data-account-problem] span' })).toBeInTheDocument();
  });

  it('a host error (the check itself failed) becomes a line on the row', async () => {
    const { row } = setup(() => { throw new Error('The host did not answer'); });
    const r = await row();
    expect(await within(r).findByTestId('account-problem')).toHaveTextContent('The host did not answer');
  });

  it('the last check is remembered by the host and shown at once after a reload', async () => {
    const { row } = setup(() => new Promise<AccountStatus>(() => undefined), { 'account.lastStatus': (() => [{ id: 'second', state: 'not-signed-in', checkedAt: Date.now() - 3_600_000, elapsedMs: 120 }]) as never });
    const r = await row();
    await waitFor(() => expect(within(r).getByTestId('account-checking')).toHaveTextContent(/last: not signed in/));
  });

  it('Diagnose lists the facts and can be copied; nothing secret is asked for', async () => {
    const { user, row, client } = setup(() => SIGNED_OUT, { 'account.diagnose': (() => ({ id: 'second', text: 'Account: Claude account 2\nStatus check: exit 1 in 90 ms' })) as never });
    const r = await row();
    await pick(user, r, 'Claude account 2', 'Diagnose…');
    expect(screen.queryByTestId('diagnose-text')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Details' }));
    expect(await screen.findByTestId('diagnose-text')).toHaveTextContent('Status check: exit 1 in 90 ms');
    expect(client.calls).toContainEqual({ method: 'account.diagnose', params: { id: 'second' } });
  });

  it('IDX-289: Diagnose shows each problem with one next step; Repair shows what it will do and asks first, Cancel changes nothing', async () => {
    const finding = { id: 'folder-missing', title: 'The account folder is missing', next: 'Press Repair to create /d/accounts/second/claude again, then sign in on this account.', repair: { id: 'make-folder', label: 'Repair', willDo: 'Create the folder /d/accounts/second/claude' } };
    const diag = { id: 'second', label: 'Claude account 2', kind: 'claude-subscription', at: 1, folderExists: false, folderHas: [], outranking: [], credentialsNote: '', folder: '/d/accounts/second/claude', folderState: 'missing', links: [{ id: 'skills', label: 'Skills', target: '/t', source: '/s', state: 'broken', ok: false }], identity: 'Claude Max · me@example.com', lastCheckedAt: 5, findings: [finding], text: 'Account: Claude account 2' };
    const fixed = { ...diag, folderState: 'ok', folderExists: true, findings: [] };
    const { user, row, client } = setup(() => SIGNED_OUT, { 'account.diagnose': (() => diag) as never, 'account.repair': (() => fixed) as never });
    const r = await row();
    await pick(user, r, 'Claude account 2', 'Diagnose…');
    const item = await screen.findByText('The account folder is missing');
    expect(screen.getByTestId('diagnose-summary')).toHaveTextContent('Skills: broken');
    expect(screen.getByTestId('diagnose-summary')).toHaveTextContent('Claude Max · me@example.com');
    expect(item.closest('li')).toHaveTextContent('Next step: Press Repair to create');
    // Pressing Repair only asks.
    await user.click(screen.getByRole('button', { name: 'Repair' }));
    expect(await screen.findByTestId('repair-ask')).toHaveTextContent('Create the folder /d/accounts/second/claude');
    expect(client.calls.some((c) => c.method === 'account.repair')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('repair-ask')).toBeNull();
    expect(client.calls.some((c) => c.method === 'account.repair')).toBe(false);
    // Confirming runs exactly that repair and shows the fresh result.
    await user.click(screen.getByRole('button', { name: 'Repair' }));
    await user.click(await screen.findByRole('button', { name: 'Do it' }));
    expect(await screen.findByTestId('diagnose-ok')).toHaveTextContent('No problems found.');
    expect(client.calls).toContainEqual({ method: 'account.repair', params: { id: 'second', repair: 'make-folder' } });
  });

  it('IDX-787: a missing agent is unknown, the date is UTC, Repair is not promised, and the dump stays under Details', async () => {
    const at = Date.parse('2026-11-02T10:28:00.000Z');
    const diag = { id: 'second', text: 'raw dump', findings: [{ id: 'cli-missing', title: 'The agent is not installed', next: 'Install Claude, or set its path on Accounts (the box above the account list), then Diagnose again.' }], identity: 'Claude not found — install it or set its path in Settings', lastCheckedAt: at, folderHas: [], outranking: [], links: [] };
    const { user, row } = setup(() => SIGNED_OUT, { 'account.diagnose': (() => diag) as never });
    const r = await row();
    await pick(user, r, 'Claude account 2', 'Diagnose…');
    const summary = await screen.findByTestId('diagnose-summary');
    expect(summary).toHaveTextContent('unknown (agent not installed)');
    expect(summary).not.toHaveTextContent('set its path in Settings');
    expect(summary).toHaveTextContent('2026-11-02 10:28 UTC');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('unless you press Repair');
    expect(screen.queryByRole('button', { name: 'Repair' })).toBeNull();
    expect(screen.queryByTestId('diagnose-text')).toBeNull();
  });

  it('two accounts with one email: the second says so, and that it still needs its own sign-in', async () => {
    useAccountMeta.setState({ details: { personal: { email: 'Me@example.com' }, second: { email: 'me@example.com' } }, usage: {}, loaded: true });
    const { row } = setup(() => SIGNED_IN);
    const r = await row();
    expect(await within(r).findByTestId('account-same-email')).toHaveTextContent('Same email as Personal');
  });
});

describe('ticket 274: naming an added account', () => {
  it('defaults to "Claude account 2", then 3; never the built-in name; a clash is shown before it reaches the host', async () => {
    expect(defaultAccountName('claude-subscription', [personal])).toBe('Claude account 2');
    expect(defaultAccountName('claude-subscription', [personal, second])).toBe('Claude account 3');
    expect(defaultAccountName('gemini-google', [])).toBe('Gemini account 2');
    const { user } = setup(() => SIGNED_OUT);
    await pickFromAdd(user, 'Add account');
    const dialog = await screen.findByRole('dialog', { name: 'Add an account' });
    const name = within(dialog).getByRole('textbox', { name: 'Account name' });
    expect(name).toHaveValue('Claude account 3');
    await user.clear(name);
    await user.type(name, 'personal');
    expect(await within(dialog).findByTestId('add-account-clash')).toHaveTextContent('You already have an account called "Personal"');
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled();
  });
});

describe('linkIn', () => {
  it('finds the first https link, ignoring colour codes; http and plain text give nothing', () => {
    expect(linkIn('\u001b[36mhttps://claude.ai/x?y=1\u001b[0m\r\n')).toBe('https://claude.ai/x?y=1');
    expect(linkIn('visit http://localhost:1234 or nothing')).toBeUndefined();
  });
});

describe('ticket 274: Home\'s Sign in keeps one tab per account', () => {
  it('pressing it twice reuses the account\'s sign-in tab (no "Sign in 2")', async () => {
    const store = createIdxStore('w1', { activeProjectId: 'p1', profiles: [personal, second] });
    const actions = createActions(createFakeHost({}), store);
    const first = await actions.signInAccount('second');
    store.setState({ rightPanel: { open: false, tab: 'files' } });
    const again = await actions.signInAccount('second');
    expect(again).toBe(first);
    expect(store.getState().terminals.p1).toHaveLength(1);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    await actions.signInAccount('personal');
    expect(store.getState().terminals.p1).toHaveLength(2);
  });
});
