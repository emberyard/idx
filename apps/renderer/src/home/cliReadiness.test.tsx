import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AGY_CHAT, CLI_IDS, CLI_READINESS, CURSOR_CLI, GEMINI_CLI, GROK_CLI, GROK_ERRORS, cursorBuildIsOld, cursorVersionFromHint } from '#config';
type CliId = (typeof CLI_IDS)[number];
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { ClaudeCheck, CursorCheck, GeminiCheck, GrokCheck } from '../host/rpc';
import { cliNotFound } from '../host/client';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { useToasts } from '../ui/Toast';
import { Composer } from '../composer/Composer';
import { HomeHero } from './HomeHero';
import { useCliReadiness } from './cliReadinessStore';
import { CliPicker } from '../composer/Pickers';
import { sanitizePrefs, usePrefs } from '../theme/prefs';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

// IDX-475: every CLI x state (ok, missing, signed out, old build) on both surfaces (New chat page, composer).
const profiles = [
  makeProfile(),
  makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
];
const OLD = '2025.11.02-abcdef0';
const claudeOk: ClaudeCheck = { found: true, path: '/x/claude', source: 'common', version: '2.1.295', signedIn: true, tried: [] };
const geminiOk: GeminiCheck = { found: true, path: '/x/gemini', source: 'common', version: '0.63.0', auth: 'api-key', agyFound: false, tried: [] };
const grokOk: GrokCheck = { found: true, path: '/x/grok', source: 'common', version: '1.0.67', auth: 'login', tried: [] };
const cursorOk: CursorCheck = { found: true, path: '/x/cursor-agent', binary: 'cursor-agent', source: 'common', version: '2026.10.22-27dcf5f', signedIn: true, tried: [] };
const agyOut: NonNullable<GeminiCheck['agy']> = { found: true, path: '/x/agy', version: '1.2.3', signedIn: false, where: 'terminal' } as never;

type Overrides = { claude?: ClaudeCheck; gemini?: GeminiCheck; grok?: GrokCheck; cursor?: CursorCheck };
const host = (o: Overrides = {}) => createFakeHost({
  'claude.check': () => o.claude ?? claudeOk, 'gemini.check': () => o.gemini ?? geminiOk, 'grok.check': () => o.grok ?? grokOk, 'cursor.check': () => o.cursor ?? cursorOk,
});
// ticket 638: the full card shows for the CLI the composer is on (the draft's account); the others fold into one line.
const home = (o: Overrides, on = 'personal') => renderWithIdx(<HomeHero />, { client: host(o), state: { profiles, draft: { model: null, mode: 'ask' as const, profileId: on } } });
const noNotices = () => { expect(screen.queryByRole('alert')).toBeNull(); expect(screen.queryByTestId('agy-preflight')).toBeNull(); };
const settle = async (client: { calls: { method: string }[] }, methods: string[]) =>
  waitFor(() => { for (const m of methods) expect(client.calls.some((c) => c.method === m)).toBe(true); });

describe('IDX-475: config model', () => {
  it('names all seven agents and one wording pattern', () => {
    expect([...CLI_IDS]).toEqual(['claude', 'gemini', 'antigravity', 'grok', 'cursor', 'opencode', 'dsh']);
    for (const id of CLI_IDS as readonly CliId[]) expect((CLI_READINESS.names as Record<CliId, string>)[id]).toBeTruthy();
    expect(CLI_READINESS.line.missing('X')).toBe('X is not installed.');
    expect(CLI_READINESS.line.signedOut('X')).toBe('X is not signed in.');
  });
  it('old build: older than the adapter capture is old, newer or unparseable is not', () => {
    expect(cursorBuildIsOld(OLD)).toBe(true);
    expect(cursorBuildIsOld('2026.01.23-916f423')).toBe(false);
    expect(cursorBuildIsOld('2026.10.22-27dcf5f')).toBe(false);
    expect(cursorBuildIsOld(undefined)).toBe(false);
    expect(cursorBuildIsOld('weird')).toBe(false);
    expect(cursorVersionFromHint(CURSOR_CLI.updateHint(OLD))).toBe(OLD);
  });
});

describe('IDX-475: New chat page, one line per agent, hidden when fine', () => {
  it('all five fine: nothing is shown', async () => {
    const { client } = Object.assign({}, { client: host() });
    renderWithIdx(<HomeHero />, { client, state: { profiles } });
    await settle(client, ['claude.check', 'gemini.check', 'grok.check', 'cursor.check']);
    await new Promise((r) => setTimeout(r, 30));
    noNotices();
    // IDX-631: no standing "where every key lives" line under the title (the sidebar's Shortcuts button and ⌘/ say it).
    expect(screen.queryByTestId('shortcuts-pointer')).toBeNull();
    expect(document.body).not.toHaveTextContent('Every key is in the Shortcuts guide');
  });

  it('claude: missing and signed out', async () => {
    const a = home({ claude: { found: false, signedIn: null, tried: [] } });
    expect(await screen.findByTestId('claude-setup-notice')).toHaveAttribute('data-kind', 'missing');
    a.unmount();
    home({ claude: { ...claudeOk, signedIn: false } });
    expect(await screen.findByTestId('claude-setup-notice')).toHaveAttribute('data-kind', 'signed-out');
  });

  it('gemini: missing and signed out', async () => {
    const a = home({ gemini: { found: false, auth: 'none', agyFound: false, tried: [] } }, 'gem');
    expect(await screen.findByTestId('gemini-setup-notice')).toHaveAttribute('data-kind', 'missing');
    a.unmount();
    home({ gemini: { ...geminiOk, auth: 'none' } }, 'gem');
    expect(await screen.findByTestId('gemini-setup-notice')).toHaveAttribute('data-kind', 'signed-out');
  });

  it('antigravity: signed out shows its line only while the box is on that agent; signed in shows nothing', async () => {
    const a = home({ gemini: { ...geminiOk, auth: 'none', agy: agyOut } });
    await settle(a.client, ['gemini.check']);
    expect(screen.queryByTestId('agy-preflight')).toBeNull(); // the box is on Claude: no Antigravity line under it (ticket 1259 round 2)
    a.unmount();
    home({ gemini: { ...geminiOk, auth: 'none', agy: agyOut } }, 'gem');
    expect(await screen.findByTestId('agy-preflight')).toHaveAttribute('data-state', 'signed-out');
  });

  it('grok: missing shows the install command with Copy (never run); signed out says run `grok` once (no sign-in button)', async () => {
    const a = home({ grok: { found: false, auth: 'none', tried: [], error: GROK_CLI.notFoundMessage } }, 'grok');
    const n = await screen.findByTestId('grok-setup-notice');
    expect(n).toHaveAttribute('data-kind', 'missing');
    expect(within(n).getByTestId('grok-install-command')).toHaveTextContent(GROK_CLI.installCommand);
    expect(within(n).getByRole('button', { name: CLI_READINESS.copyInstall })).toBeInTheDocument();
    a.unmount();
    home({ grok: { ...grokOk, auth: 'none' } }, 'grok');
    const s = await screen.findByTestId('grok-setup-notice');
    expect(s).toHaveAttribute('data-kind', 'signed-out');
    expect(s).toHaveTextContent('run `grok` once');
    expect(within(s).queryByRole('button', { name: /sign in with|log ?in/i })).toBeNull();
  });

  it('cursor: missing, signed out, old build', async () => {
    const a = home({ cursor: { found: false, tried: [], error: CURSOR_CLI.notFoundMessage } }, 'cur');
    const m = await screen.findByTestId('cursor-setup-notice');
    expect(m).toHaveAttribute('data-kind', 'missing');
    expect(within(m).getByTestId('cursor-command')).toHaveTextContent(CURSOR_CLI.installCommand);
    await (await import('@testing-library/user-event')).default.setup().click(within(m).getByRole('button', { name: CLI_READINESS.copyInstall }));
    expect(await navigator.clipboard.readText()).toBe(CURSOR_CLI.installCommand);
    a.unmount();
    const b = home({ cursor: { ...cursorOk, signedIn: false } }, 'cur');
    const s = await screen.findByTestId('cursor-setup-notice');
    expect(s).toHaveAttribute('data-kind', 'signed-out');
    expect(s).toHaveTextContent('cursor-agent login');
    expect(within(s).queryByRole('button', { name: /sign in with|^log ?in/i })).toBeNull();
    b.unmount();
    home({ cursor: { ...cursorOk, version: OLD } }, 'cur');
    const o = await screen.findByTestId('cursor-setup-notice');
    expect(o).toHaveAttribute('data-kind', 'old-build');
    expect(o).toHaveTextContent(OLD);
    expect(within(o).getByTestId('cursor-command')).toHaveTextContent(CURSOR_CLI.updateCommand);
  });

  it('IDX-1162: agents the composer is not on fold away; the page draws no line, the agent picker lists them and Set up… shows their cards', async () => {
    useCliReadiness.setState({ notSetUp: [], showCards: false });
    const client = host({ gemini: { found: false, auth: 'none', agyFound: false, tried: [] }, grok: { found: false, auth: 'none', tried: [] }, cursor: { ...cursorOk, signedIn: false } });
    const { user } = renderWithIdx(<><HomeHero /><CliPicker /></>, { client, state: { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    await waitFor(() => expect(useCliReadiness.getState().notSetUp).toEqual(['gemini', 'grok', 'cursor']));
    expect(screen.queryByTestId('cli-not-set-up')).toBeNull();
    for (const id of ['gemini', 'grok', 'cursor']) expect(screen.queryByTestId(`${id}-setup-notice`)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    // IDX-1183: the CLIs that are not ready are one group ("Not set up") with a row each; there is no separate "Not set up: …" line.
    expect(await screen.findByText(/^Not (set up|installed)$/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/cannot run yet|is not installed/)).toHaveLength(3));
    await user.click(screen.getByRole('menuitem', { name: CLI_READINESS.setUp }));
    for (const id of ['gemini', 'grok', 'cursor']) expect(await screen.findByTestId(`${id}-setup-notice`)).toBeInTheDocument();
  });

  it('IDX-1183 UX-03: an agent that is not ready sits in its own group and picking it opens setup; it never becomes the chat\'s agent', async () => {
    useCliReadiness.setState({ notSetUp: [], showCards: false });
    const client = host({ gemini: { found: false, auth: 'none', agyFound: false, tried: [] }, grok: { found: false, auth: 'none', tried: [] }, cursor: { ...cursorOk, signedIn: false } });
    const { user, store } = renderWithIdx(<><HomeHero /><CliPicker /></>, { client, state: { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    await waitFor(() => expect(useCliReadiness.getState().notSetUp).toEqual(['gemini', 'grok', 'cursor']));
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    expect(await screen.findByText(/^Not (set up|installed)$/)).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: new RegExp(`^Gemini`) }));
    expect(store.getState().draft.profileId).toBe('personal');
    expect(await screen.findByTestId('gemini-setup-notice')).toBeInTheDocument();
  });

  it('ticket 638: the agent the composer is on keeps its full card; a fine agent is never listed as not set up', async () => {
    useCliReadiness.setState({ notSetUp: [], showCards: false });
    home({ claude: { found: false, signedIn: null, tried: [] }, grok: { found: false, auth: 'none', tried: [] } });
    expect(await screen.findByTestId('claude-setup-notice')).toHaveAttribute('data-kind', 'missing');
    await waitFor(() => expect(useCliReadiness.getState().notSetUp).toEqual(['grok']));
  });

  it('IDX-1850: a signed-out default sign-in does not tag Claude Not set up while another Claude account works; unknown says nothing', async () => {
    useCliReadiness.setState({ notSetUp: [], showCards: false });
    const two = [...profiles, makeProfile({ id: 'c2', label: 'Second', provider: 'claude', kind: 'claude-subscription' })];
    const on = (list: typeof profiles, claude: ClaudeCheck) => renderWithIdx(<HomeHero />, { client: host({ claude, grok: { found: false, auth: 'none', tried: [] } }), state: { profiles: list, draft: { model: null, mode: 'ask' as const, profileId: 'cur' } } });
    const a = on(two, { ...claudeOk, signedIn: false });
    await waitFor(() => expect(useCliReadiness.getState().notSetUp).toEqual(['grok']));
    a.unmount();
    // Only the default account, signed out: Claude really is not set up.
    useCliReadiness.setState({ notSetUp: [], showCards: false });
    on(profiles, { ...claudeOk, signedIn: false });
    await waitFor(() => expect(useCliReadiness.getState().notSetUp).toEqual(['claude', 'grok']));
  });

  it('no Grok / Cursor account: they are not checked or mentioned', async () => {
    const client = host({ grok: { found: false, auth: 'none', tried: [] }, cursor: { found: false, tried: [] } });
    renderWithIdx(<HomeHero />, { client, state: { profiles: profiles.slice(0, 2) } });
    await settle(client, ['claude.check']);
    expect(client.calls.some((c) => c.method === 'grok.check' || c.method === 'cursor.check')).toBe(false);
  });
});

describe('IDX-475: composer, Grok and Cursor use the same inline notice as the other agents', () => {
  const stopped = (kind: 'grok' | 'cursor', lastError: string) => ({
    profiles, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, profileId: kind === 'grok' ? 'grok' : 'cur', status: 'error', lastError }) },
  });
  const cases: Array<[string, 'grok' | 'cursor', string, string, string]> = [
    ['grok missing', 'grok', GROK_CLI.notFoundMessage, 'grok-setup-notice', 'missing'],
    ['grok signed out', 'grok', GROK_ERRORS.not_signed_in, 'grok-setup-notice', 'signed-out'],
    ['cursor missing', 'cursor', CURSOR_CLI.notFoundMessage, 'cursor-setup-notice', 'missing'],
    ['cursor signed out (cursor-agent)', 'cursor', CURSOR_CLI.signInHint('cursor-agent'), 'cursor-setup-notice', 'signed-out'],
    ['cursor signed out (agent)', 'cursor', CURSOR_CLI.signInHint('agent'), 'cursor-setup-notice', 'signed-out'],
    ['cursor old build', 'cursor', `Cursor CLI stopped unexpectedly (exit 1). ${CURSOR_CLI.updateHint(OLD)}`, 'cursor-setup-notice', 'old-build'],
  ];
  for (const [name, kind, reason, testid, dataKind] of cases) {
    it(name, () => {
      renderWithIdx(<Composer />, { state: stopped(kind, reason) });
      expect(screen.getByTestId(testid)).toHaveAttribute('data-kind', dataKind);
      expect(screen.queryByTestId('session-stopped')).toBeNull();
    });
  }

  it('cursor failure on a CURRENT build keeps the plain stopped line (not mislabelled as an old build)', () => {
    renderWithIdx(<Composer />, { state: stopped('cursor', `Cursor CLI stopped unexpectedly. ${CURSOR_CLI.updateHint('2026.10.22-27dcf5f')}`) });
    expect(screen.queryByTestId('cursor-setup-notice')).toBeNull();
    expect(screen.getByTestId('start-failure')).toBeInTheDocument(); // ticket 531: the shared failure screen, not a dead-end line
  });

  it('a missing cursor-agent on send becomes the inline notice (store state), not only a toast; signed out raises no toast', async () => {
    const err = new RpcError(RpcErrorCode.CursorNotFound, CURSOR_CLI.notFoundMessage, { found: false, tried: [] });
    expect(cliNotFound(err)).toBe('cursor');
    const client = createFakeHost({ 'session.create': () => { throw err; } });
    const store = createIdxStore('w1', { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'cur' }, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    await waitFor(() => expect(store.getState().claudeNotice).toMatchObject({ cli: 'cursor' }));
    actions.dispose();
    useToasts.setState({ items: [] });
    const signedOut = createFakeHost({ 'session.create': () => { throw new Error(CURSOR_CLI.signInHint('cursor-agent')); } });
    const s2 = createIdxStore('w2', { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'cur' }, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const a2 = createActions(signedOut, s2);
    await a2.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(useToasts.getState().items).toHaveLength(0);
    // control: any other failure is reported once, on the message itself (ticket 2003)
    const s3 = createIdxStore('w3', { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'cur' }, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const other = createActions(createFakeHost({ 'session.create': () => { throw new Error('boom'); } }), s3);
    await other.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(useToasts.getState().items).toHaveLength(0);
    expect(JSON.stringify(s3.getState())).toContain('boom');
    other.dispose();
    a2.dispose();
  });

  it('keeps Gemini and Antigravity constants in sync with the shared model', () => {
    expect(GEMINI_CLI.notFoundMessage).toBeTruthy();
    expect(AGY_CHAT.copy.signedOut).toBeTruthy();
  });
});

// Ticket 1384: Grok turned off (left out of the model picker) or not installed (the host marked it): the New chat page sends no probe for it.
describe('no probe for an agent that is hidden or not installed', () => {
  it('hidden Grok and missing Cursor: no grok.check, no cursor.check, no notice; Claude and Gemini are still checked', async () => {
    usePrefs.setState(sanitizePrefs({ pickerHidden: ['grok'] }));
    try {
      const list = [profiles[0]!, profiles[1]!, profiles[2]!, { ...profiles[3]!, available: false }];
      const r = renderWithIdx(<HomeHero />, { client: host(), state: { profiles: list, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
      await settle(r.client, ['claude.check', 'gemini.check']);
      await new Promise((res) => setTimeout(res, 30));
      expect(r.client.calls.some((c) => c.method === 'grok.check')).toBe(false);
      expect(r.client.calls.some((c) => c.method === 'cursor.check')).toBe(false);
      noNotices();
    } finally { usePrefs.setState(sanitizePrefs({})); }
  });
  it('the agent the composer is on is still checked, even when hidden', async () => {
    usePrefs.setState(sanitizePrefs({ pickerHidden: ['grok'] }));
    try {
      const r = renderWithIdx(<HomeHero />, { client: host(), state: { profiles, draft: { model: null, mode: 'ask' as const, profileId: 'grok' } } });
      await settle(r.client, ['grok.check']);
    } finally { usePrefs.setState(sanitizePrefs({})); }
  });
});
