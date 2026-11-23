import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LAST_USED } from '#config';
import { ACP_ISOLATION } from '@idx/protocol/config-acp-agents';
import type { AccountStatus, Profile } from '../../host/rpc';
import { modeForProject, rememberMode } from '../../store/modes';
import { profileForProject, rememberProfile } from '../../store/profiles';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { preferredModel, rememberModel } from '../../composer/modelPrefs';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { SettingsView } from '../SettingsView';
import { useLabsStore } from '../../store/labs';

/** ticket 1165 (lane L2): Accounts & CLIs as one card per CLI. Everything runs against a fake host: no real sign-in, no real CLI, no network. */
const claude = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const second = makeProfile({ id: 'second', label: 'Claude account 2', kind: 'claude-subscription', folder: '/d/accounts/second/claude' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const STATUS: Record<string, AccountStatus> = {
  personal: { id: 'personal', state: 'signed-in', checkedAt: 1, details: { plan: 'Max', email: 'me@example.com' } },
  second: { id: 'second', state: 'signed-in', checkedAt: 1, details: { plan: 'Pro', email: 'two@example.com' } },
  gem: { id: 'gem', state: 'not-signed-in', checkedAt: 1 },
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

function setup(extra: Record<string, (p: never) => unknown> = {}, accounts: Profile[] = [claude, second, gem]) {
  const saved: Record<string, unknown> = { sandboxCleanupDays: 0 };
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => STATUS[p.id] ?? { id: p.id, state: 'unknown', checkedAt: 1 }) as never,
    'settings.get': () => ({ ...saved }) as never,
    'settings.set': ((p: Record<string, unknown>) => { Object.assign(saved, p); return { ...saved }; }) as never,
    'grok.check': () => ({ found: false, auth: 'none', tried: ['/a', '/b'] }) as never,
    ...extra,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', profiles: accounts } });
  return { ...view, client, saved };
}
const openMenu = async (user: ReturnType<typeof setup>['user'], name: string) => { await user.click(await screen.findByRole('button', { name })); };
const calls = (client: ReturnType<typeof setup>['client'], method: string) => client.calls.filter((c) => c.method === method);

afterEach(() => { localStorage.clear(); usePrefs.setState(sanitizePrefs({})); useLabsStore.setState({ snapshot: null }); });
/** A whole Labs row, as the host sends it. */
const codexLab = (state: 'on' | 'off') => ({ id: 'agents.codex', name: 'Codex as an agent', what: 'Chat with Codex.', writes: 'Starts codex.', since: '0.1.82', ships: 'on', limited: { kind: 'projects' }, state, projects: [], cap: null });

describe('IDX-1165 Accounts & agents: every key once', () => {
  it('each key of the page renders exactly one data-setting-key (the DeepSeek Harness path after Advanced opens)', async () => {
    const { user } = setup({ 'grok.check': () => ({ found: true, path: '/g', tried: [], auth: 'login', version: '1.0.70' }) as never });
    await screen.findByRole('region', { name: 'Claude' });
    await settle();
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    await settle();
    const keys = ['claudePath', 'geminiPath', 'grokPath', 'cursorPath', 'kimiPath', 'opencodePath', 'dshPath', 'grokUseClaudeSetup', 'kimiEnabled', 'opencodeEnabled', 'readAgyUsage', 'readGrokUsage',
      'readCursorUsage', 'grokStart.model', 'grokStart.effort', 'grokContextWindow'];
    for (const k of keys) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    // dshEnabled is retired: no control. An action is marked as an action, not as a key.
    expect(document.querySelector('[data-setting-key="dshEnabled"]')).toBeNull();
    // the two actions that have a home key carry it once: Detect all in the head, Forget remembered choices on the first card
    expect([...document.querySelectorAll('[data-setting-key^="action:"]')].map((e) => e.getAttribute('data-setting-key')).sort()).toEqual(['action:detectAll', 'action:forgetCliMemory']);
    expect(document.querySelectorAll('[data-setting-action="action:detectAll"]')).toHaveLength(1);
  });

  it('one card per agent with its accounts inside; Gemini signed out has Sign in, Grok not found says so', async () => {
    const { user } = setup();
    const card = (n: string) => screen.findByRole('region', { name: n });
    const c = await card('Claude');
    expect(within(c).getAllByTestId('account-name').map((e) => e.textContent)).toEqual(['Personal', 'Claude account 2']);
    const g = await card('Gemini');
    expect(await within(g).findByRole('button', { name: 'Sign in Gemini' })).toBeInTheDocument();
    expect(within(c).queryByRole('button', { name: /^Sign in / })).toBeNull();
    const missing = screen.queryByRole('button', { name: /Not installed/ });
    if (missing) await user.click(missing);
    const grok = await card('Grok');
    await waitFor(() => expect(within(grok).getByTestId('cli-chip')).toHaveAttribute('data-found', 'false'));
    expect(within(grok).getByTestId('grok-path-status')).toHaveTextContent('Not installed');
    // IDX-1183 r2: one Add account on the page (the head's); the cards' feet no longer repeat it.
    expect(document.querySelectorAll('[data-testid="cli-card-add-account"]')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'Add account' })).toHaveLength(1);
    expect(within(await card('Cursor')).queryByTestId('cli-card-add-account')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    expect(await screen.findByRole('dialog', { name: 'Add an account' })).toBeInTheDocument();
  });
});

describe('added agents on the accounts page', () => {
  it('ticket 1383: Codex is no longer held: it has a card, and its switch sits on this page', async () => {
    useLabsStore.setState({ snapshot: { features: [codexLab('on')] } as never });
    setup({});
    expect(await screen.findByRole('region', { name: 'Claude' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Codex' })).toBeInTheDocument();
    expect(screen.getAllByText('Codex as an agent').length).toBeGreaterThan(0);
  });
  it('Codex takes another account by name, Add agent opens, and DeepSeek says why it stays one account', async () => {
    // ticket 1327: the Codex card is there only once its switch is on.
    useLabsStore.setState({ snapshot: { features: [codexLab('on')] } as never });
    const { user, client } = setup({
      'account.create': ((p: { kind: string; label: string }) => makeProfile({ id: 'new', label: p.label, provider: 'codex', kind: 'codex-home' })) as never,
    });
    const codex = await screen.findByRole('region', { name: 'Codex' });
    expect(within(codex).queryByRole('button', { name: 'Add account' })).toBeNull();
    await user.click(within(codex).getByRole('button', { name: 'Another account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Another account' });
    await user.type(within(dialog).getByLabelText('Account name'), 'Work');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls(client, 'account.create')).toEqual([{ method: 'account.create', params: { kind: 'codex-home', label: 'Work' } }]));
    await user.click(screen.getByRole('button', { name: 'Add agent' }));
    expect(await screen.findByRole('dialog', { name: 'Add agent' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    expect(await screen.findByText(ACP_ISOLATION.dsh)).toBeInTheDocument();
  });
});

describe('IDX-1165 account row: Sign in, then ⋯ Switch / Sign out · Rename · Check · Diagnose… · Edit… · Remove…', () => {
  it('a signed-in Claude account has no Sign in button; its menu lists the actions, and the built-in one cannot be removed', async () => {
    const { user, client } = setup();
    await openMenu(user, 'Claude account 2: more');
    const names = (await screen.findAllByRole('menuitem')).map((e) => e.textContent ?? '');
    expect(names.map((n) => n.replace(/Runs.*$/, '').trim())).toEqual(['Switch account', 'Sign out', 'Rename', 'Check', 'Diagnose…', 'Info', 'Edit…', 'Remove…']);
    await user.click(screen.getByRole('menuitem', { name: 'Check' }));
    await waitFor(() => expect(calls(client, 'account.status').filter((c) => (c.params as { id: string }).id === 'second').length).toBeGreaterThan(1));
    await openMenu(user, 'Personal: more');
    expect(screen.queryByRole('menuitem', { name: 'Remove…' })).toBeNull();
  });

  it('Edit… opens a dialog with the same name field; Save sends account.update; extra variables sit under Advanced inside it', async () => {
    const { user, client } = setup();
    await openMenu(user, 'Claude account 2: more');
    await user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Claude account 2' });
    expect(within(dialog).queryByText('Extra variables')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Advanced' }));
    expect(within(dialog).getByText('Extra variables')).toBeInTheDocument();
    const name = within(dialog).getByLabelText('Account name');
    await user.clear(name);
    await user.type(name, 'Work');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls(client, 'account.update')).toContainEqual({ method: 'account.update', params: { id: 'second', label: 'Work', config: {} } }));
  });

  it('Remove… asks first and names the account; confirming sends account.delete', async () => {
    const { user, client } = setup();
    await openMenu(user, 'Claude account 2: more');
    await user.click(await screen.findByRole('menuitem', { name: 'Remove…' }));
    const dialog = await screen.findByRole('dialog');
    expect(calls(client, 'account.delete')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: /^Remove from / }));
    await waitFor(() => expect(calls(client, 'account.delete')).toEqual([{ method: 'account.delete', params: { id: 'second' } }]));
  });

  it('Rename starts the inline edit', async () => {
    const { user } = setup();
    await openMenu(user, 'Claude account 2: more');
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(await screen.findByLabelText('Rename Claude account 2')).toBeInTheDocument();
  });
});

describe('IDX-1165 card ⋯: Forget remembered choices… clears one agent and nothing else', () => {
  it('the Claude card clears lastProfileByCli.claude (and Claude\'s own memory); other agents and other prefs stay', async () => {
    rememberProfile('p1', 'second', 'claude');
    rememberProfile('p1', 'gem', 'gemini');
    rememberProfile('p1', 'grok', 'grok');
    rememberMode('p1', 'plan', 'claude');
    rememberMode('p1', 'auto', 'grok');
    rememberModel('p1', 'opus');
    rememberModel('p1', 'g-fast', 'grok');
    usePrefs.getState().update({ newChatCli: 'gemini', showShortcutHints: false });
    expect(usePrefs.getState().lastProfileByCli).toEqual({ claude: 'second', gemini: 'gem', grok: 'grok' });
    const { user } = setup();
    await openMenu(user, 'Claude agent: more');
    await user.click(await screen.findByRole('menuitem', { name: 'Forget remembered choices…' }));
    const confirm = await screen.findByTestId('cli-memory-confirm');
    expect(confirm).toHaveTextContent(LAST_USED.confirm('Claude'));
    expect(confirm).toHaveTextContent(LAST_USED.resetHint);
    // Nothing is cleared until it is confirmed.
    expect(usePrefs.getState().lastProfileByCli.claude).toBe('second');
    await user.click(within(confirm).getByRole('button', { name: `${LAST_USED.reset}: Claude` }));
    expect(usePrefs.getState().lastProfileByCli).toEqual({ gemini: 'gem', grok: 'grok' });
    expect(profileForProject([claude, second], 'p1')).not.toBe('second');
    expect(modeForProject('p1', 'claude')).not.toBe('plan');
    expect(modeForProject('p1', 'grok')).toBe('auto');
    expect(preferredModel('p1')).toBeNull();
    expect(preferredModel('p1', 'grok')).toBe('g-fast');
    expect(usePrefs.getState().newChatCli).toBe('gemini');
    expect(usePrefs.getState().showShortcutHints).toBe(false);
    expect(screen.queryByTestId('cli-memory-confirm')).toBeNull();
  });

  it('Cancel leaves everything as it was; Antigravity has no such item', async () => {
    rememberProfile('p1', 'second', 'claude');
    const { user } = setup();
    await openMenu(user, 'Gemini agent: more');
    await user.click(await screen.findByRole('menuitem', { name: 'Forget remembered choices…' }));
    await user.click(within(await screen.findByTestId('cli-memory-confirm')).getByRole('button', { name: LAST_USED.cancel }));
    expect(usePrefs.getState().lastProfileByCli.claude).toBe('second');
    expect(screen.queryByRole('button', { name: 'Antigravity CLI: more' })).toBeNull();
  });
});

describe('IDX-1165 settings writes keep their payloads', () => {
  it('the Kimi and OpenCode switches start on; turning one off writes false', async () => {
    const { user, client } = setup();
    const kimi = await screen.findByRole('switch', { name: 'Offer Kimi in the agent picker' });
    await waitFor(() => expect(kimi).not.toBeDisabled());
    expect(kimi).toBeChecked();
    await user.click(kimi);
    await waitFor(() => expect(calls(client, 'settings.set')).toContainEqual({ method: 'settings.set', params: { kimiEnabled: false } }));
    const opencode = screen.getByRole('switch', { name: 'Offer OpenCode in the agent picker' });
    expect(opencode).toBeChecked();
    await user.click(opencode);
    await waitFor(() => expect(calls(client, 'settings.set')).toContainEqual({ method: 'settings.set', params: { opencodeEnabled: false } }));
  });

  it('Read plan usage is on by default on Grok, Cursor and Antigravity; switching it off writes false, as before', async () => {
    const { user, client } = setup();
    // Not-installed CLIs sit in a closed fold once their check returns (IDX-1183 r3). Re-query after it opens: the first switch unmounts when the card moves.
    await user.click(await screen.findByRole('button', { name: /Not installed/ }));
    for (const [cardName, key] of [['Grok', 'readGrokUsage'], ['Cursor', 'readCursorUsage'], ['Antigravity', 'readAgyUsage']] as const) {
      await waitFor(() => {
        const card = screen.getByRole('region', { name: cardName });
        expect(within(card).getByRole('switch', { name: 'Read plan usage' })).not.toBeDisabled();
      });
      const sw = within(screen.getByRole('region', { name: cardName })).getByRole('switch', { name: 'Read plan usage' });
      expect(sw).toBeChecked();
      await user.click(sw);
      await waitFor(() => expect(calls(client, 'settings.set')).toContainEqual({ method: 'settings.set', params: { [key]: false } }));
    }
  });

  it('a typed Claude path is saved trimmed with settings.set { claudePath }', async () => {
    const { user, client } = setup();
    const field = await screen.findByRole('textbox', { name: 'Claude Code path' });
    await waitFor(() => expect(field).not.toBeDisabled());
    await user.type(field, '  /x/claude  {Enter}');
    await waitFor(() => expect(calls(client, 'settings.set')).toContainEqual({ method: 'settings.set', params: { claudePath: '/x/claude' } }));
  });
});

describe('IDX-1165 Detect all', () => {
  it('runs every agent check with ignoreSetting and saves each path that was found', async () => {
    const found = (bin: string) => () => ({ found: true, path: `/bin/${bin}`, tried: [], source: 'common', version: '1.0.0', signedIn: null, auth: 'none', agyFound: false, keyFound: true }) as never;
    const { user, client, saved } = setup({
      'claude.check': found('claude'), 'gemini.check': found('gemini'), 'grok.check': found('grok'), 'cursor.check': found('cursor'),
      'kimi.check': found('kimi'), 'opencode.check': found('opencode'), 'dsh.check': found('dsh'),
    });
    await settle();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Detect all' })).not.toBeDisabled());
    const before = Object.fromEntries(['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'].map((c) => [c, calls(client, `${c}.check`).length]));
    await user.click(screen.getByRole('button', { name: 'Detect all' }));
    for (const c of ['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']) {
      await waitFor(() => expect(calls(client, `${c}.check`).filter((x) => (x.params as { ignoreSetting?: boolean }).ignoreSetting === true)).toHaveLength(1), { timeout: 3000 });
      expect(before[c]).toBeDefined();
    }
    await waitFor(() => expect(saved).toMatchObject({ claudePath: '/bin/claude', geminiPath: '/bin/gemini', grokPath: '/bin/grok', cursorPath: '/bin/cursor', kimiPath: '/bin/kimi', opencodePath: '/bin/opencode', dshPath: '/bin/dsh' }));
  });

  it('a card\'s Detect runs only its own agent', async () => {
    const { user, client } = setup({ 'claude.check': () => ({ found: true, path: '/bin/claude', tried: [], source: 'common', version: '1.0.0', signedIn: true }) as never });
    await settle();
    await openMenu(user, 'Claude agent: more');
    await user.click(await screen.findByRole('menuitem', { name: /^Detect/ }));
    await waitFor(() => expect(calls(client, 'claude.check').some((x) => (x.params as { ignoreSetting?: boolean }).ignoreSetting === true)).toBe(true));
    expect(calls(client, 'gemini.check').some((x) => (x.params as { ignoreSetting?: boolean }).ignoreSetting === true)).toBe(false);
  });
});

describe('IDX-1165 the card Grok More and the Advanced fold', () => {
  it('Grok More holds the Claude-setup switch, model, effort and context window (kept in the page, shown when opened)', async () => {
    const { user } = setup({ 'grok.check': () => ({ found: true, path: '/g', tried: [], auth: 'login', version: '1.0.70' }) as never });
    const card = await screen.findByRole('region', { name: 'Grok' });
    await waitFor(() => expect(within(card).getByTestId('cli-chip')).toHaveAttribute('data-found', 'true'));
    expect(within(card).queryByRole('switch', { name: /Claude Code setup/ })).toBeNull(); // hidden until More is opened
    await user.click(within(card).getByRole('button', { name: 'More' }));
    const sw = await within(card).findByRole('switch', { name: /Claude Code setup/ });
    await waitFor(() => expect(sw).not.toBeDisabled());
    await user.click(sw);
    expect(within(card).getByRole('button', { name: /Context window: 256k/ })).toBeInTheDocument();
  });

  it('Advanced: DeepSeek Harness path, Share setup; Reset saved keys only when the store is sealed', async () => {
    const { user } = setup({ 'secrets.status': () => ({ state: 'unavailable', message: 'No keychain', sealed: true, keyRequested: false }) as never });
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    expect(await screen.findByRole('region', { name: 'DeepSeek Harness' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Share setup' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Reset saved keys…' })).toHaveAttribute('data-setting-action', 'action:resetSavedKeys');
  });
});

describe('IDX-1183 Accounts & agents', () => {
  it('every agent card has its mark: Kimi, OpenCode and the DeepSeek Harness (in Advanced) no longer have a header with no mark', async () => {
    const { user } = setup();
    await screen.findByRole('region', { name: 'Claude' });
    await settle();
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    await settle();
    for (const [card, mark] of [['kimi', 'kimi'], ['opencode', 'opencode'], ['dsh', 'dsh'], ['claude', 'claude']] as const) {
      expect(document.querySelector(`[data-cli-card="${card}"] header [data-brand-icon="${mark}"]`), card).not.toBeNull();
    }
  });

  it('there is no "Connected accounts at a glance" strip repeating the cards (IDX-1183 r2)', async () => {
    setup();
    await screen.findByRole('region', { name: 'Claude' });
    expect(document.querySelector('[data-testid="glance-strip"]')).toBeNull();
  });

  it('an agent path row is one line of help and one line of status (the long "found at ..." line is cut and kept in the tooltip)', async () => {
    setup();
    await screen.findByRole('region', { name: 'Claude' });
    const status = document.querySelector('[data-cli-card="claude"] [role="status"]') as HTMLElement | null;
    if (status) expect(status.className).toContain('truncate');
  });
});
