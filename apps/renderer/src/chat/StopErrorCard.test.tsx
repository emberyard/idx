import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { REFUSAL, STOP_ERROR, SIGN_IN_STOP, refusalMessage } from '#config';
import { useSignIn } from '../accounts/signin';
import { useSwitcher } from '../composer/switcher/ModelSwitcher';
import { CLAUDE_REPORTED } from '@idx/protocol/config';
import { SIGN_IN_SWITCH } from '@idx/protocol/config-start-failure';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { waitingChats } from '../store/needsYou';
import { chatFacts, buildChatActions } from './chatActions';
import { useDismissedErrors } from '../store/dismissedErrors';
import { renderWithIdx } from '../test/render';
import { Composer } from '../composer/Composer';
import { TranscriptStopError } from './StopErrorCard';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

// ticket 926: a chat that stopped with an error shows what went wrong and the ways on, not a grey line with the raw JSON.
const RAW = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
const state = (lastError: string, withPrompt = true) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError }) },
  messages: { s1: withPrompt ? [{ id: 'u1', sessionId: 's1', role: 'user' as const, parts: [{ type: 'text' as const, text: 'Run the tests' }], ts: 1 }] : [] },
});

describe('IDX-1775: Details expands in place and never navigates', () => {
  it('Details shows the output in the card and leaves the view alone; the Diagnostics jump is a separate quiet link inside', () => {
    const { store } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    const before = store.getState().view;
    expect(screen.queryByTestId('stop-log-link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('overloaded_error');
    expect(store.getState().view).toBe(before);
    expect(store.getState().settingsSection).not.toBe('diagnostics');
    fireEvent.click(screen.getByTestId('stop-log-link'));
    expect(store.getState().settingsSection).toBe('diagnostics');
  });
  it('a short message with no separate detail still shows the raw output on Details', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state('Claude Code stopped with an error') });
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('Claude Code stopped with an error');
  });
  it('after a retry the chat works again and the card is gone', () => {
    const { store } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.getByTestId('session-stopped')).toBeInTheDocument();
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' } } })); });
    expect(screen.queryByTestId('session-stopped')).toBeNull();
  });
});

describe('ticket 926: stop error card', () => {
  it('says the plain reason, keeps the CLI words behind a fold, and Retry sends the last message again', async () => {
    const client = createFakeHost({ 'session.send': () => undefined });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: state(RAW) });
    const card = screen.getByRole('alert');
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(STOP_ERROR.statuses[529]!);
    expect(card).not.toHaveTextContent(STOP_ERROR.title);
    expect(screen.queryByTestId('stop-detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('overloaded_error');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) }));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.send' && (c.params as { text: string }).text === 'Run the tests')).toBe(true));
    expect(screen.getByRole('button', { name: new RegExp(STOP_ERROR.copy) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(STOP_ERROR.log) })).toBeInTheDocument();
  });

  it('a long CLI message shows its end, and Show the full message opens all of it', () => {
    const long = `first-line-marker\n${Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')}`;
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(`${RAW} ${long}`) });
    expect(screen.queryByTestId('stop-detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('first-line-marker');
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('line 29');
  });

  it('IDX-1158: Copy output copies the CLI text, and a failed chat with no stored text still gets the card', async () => {
    const user = userEvent.setup();
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    await user.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    await user.click(screen.getByRole('button', { name: new RegExp(STOP_ERROR.copy) }));
    await vi.waitFor(async () => expect(await navigator.clipboard.readText()).toBe(RAW));
  });
  it('IDX-1158: no stored text still shows the card, with Retry and the log, and nothing to copy', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state('') });
    expect(screen.getByTestId('session-stopped')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByRole('button', { name: new RegExp(STOP_ERROR.log) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(STOP_ERROR.copy) })).toBeNull();
  });

  it('a short reason is the line itself; with no message yet the action restarts instead', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: { ...state('Claude Code stopped with an error'), messages: { s1: [{ id: 'a1', sessionId: 's1', role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'hi' }], ts: 1 }] } } });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent('Claude Code stopped with an error.');
    expect(screen.queryByTestId('stop-detail')).toBeNull();
    expect(screen.getByRole('button', { name: new RegExp(STOP_ERROR.restart) })).toBeInTheDocument();
  });

  it('shows at the end of the transcript, not above the message box, and not for an empty chat or a setup problem', () => {
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.queryByTestId('session-stopped')).toBeNull();
  });
  it('an empty chat (start failure screen) gets no card', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW, false) });
    expect(screen.queryByTestId('session-stopped')).toBeNull();
  });
});

describe('IDX-1183 UX-55 / UX-56: one failure card', () => {
  const GONE = 'Claude Code conversation prov-5 was not found on this Mac';
  it('a conversation the CLI no longer has: Start fresh with notes is the primary action and Retry is gone', async () => {
    const client = createFakeHost({
      'session.recap': () => ({ sessionId: 's1', kind: 'claude', firstAsks: ['Run the tests'], lastAsks: ['Run the tests'], lastReply: null, files: { count: 0, add: 0, del: 0, paths: [] }, ticket: null, pr: null, contextTokens: null, compacted: false, transcriptPath: null, messageCount: 1 }),
      'defaults.texts': () => ({}),
    });
    const { user } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: state(GONE) });
    expect(screen.queryByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeNull();
    await user.click(screen.getByRole('button', { name: STOP_ERROR.startFresh }));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.recap')).toBe(true));
  });
  it('another failure keeps Retry as the primary action', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: STOP_ERROR.startFresh })).toBeNull();
  });
});

describe('one sentence, raw text only behind Details', () => {
  it('a reason that used to repeat the title is the one line', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state('The agent stopped before it answered. The CLI exited with code 1.') });
    expect(screen.getAllByText(/The agent stopped/)).toHaveLength(1);
    expect(screen.queryByTestId('stop-detail')).toBeNull();
  });
  it('a missing model offers the download command, not Retry', async () => {
    const user = userEvent.setup();
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state('model "qwen3-coder" not found, try pulling it first') });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(STOP_ERROR.modelMissingFor('qwen3-coder'));
    expect(screen.queryByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeNull();
    await user.click(screen.getByRole('button', { name: STOP_ERROR.copyCommand }));
    await vi.waitFor(async () => expect(await navigator.clipboard.readText()).toBe(STOP_ERROR.modelPull('qwen3-coder')));
  });
  it('a provider error does not add a second title', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.queryByText(STOP_ERROR.title)).toBeNull();
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(STOP_ERROR.statuses[529]!);
  });
});

describe('IDX-1688: a failed connection on an account with a gateway address names the gateway', () => {
  const withGateway = (gatewayUrl: string | undefined, lastError: string) => ({
    ...state(lastError),
    profiles: [makeProfile({ id: 'a1', kind: 'claude-subscription', ...(gatewayUrl ? { config: { gatewayUrl } } : {}) })],
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError, profileId: 'a1' }) },
  });
  it('says Could not reach the gateway <host>; without an address it keeps the generic line', () => {
    const { unmount } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: withGateway('https://aperture.example.ts.net', 'connect ECONNREFUSED 100.64.0.9:443') });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(STOP_ERROR.gateway('aperture.example.ts.net'));
    unmount();
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: withGateway(undefined, 'connect ECONNREFUSED 100.64.0.9:443') });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(STOP_ERROR.serverDown);
  });
});

describe('ticket 1743: a chat that says it is signed out asks the account before it says so', () => {
  const NOT_LOGGED_IN = CLAUDE_REPORTED.signInExpired;
  const withAccount = (lastError: string) => ({
    ...state(lastError),
    profiles: [makeProfile({ id: 'a1', label: 'Dubmate', kind: 'claude-subscription' })],
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError, profileId: 'a1' }) },
  });
  type SignState = 'signed-in' | 'not-signed-in' | 'unknown';
  const status = (state: SignState) => ({ 'account.status': (p: unknown) => ({ id: (p as { id: string }).id, state, checkedAt: 1 }) });

  it('the account is still signed in: no "expired" claim, Retry is the primary action', async () => {
    const client = createFakeHost(status('signed-in'));
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: withAccount(NOT_LOGGED_IN) });
    await vi.waitFor(() => expect(screen.getByTestId('stop-reason')).toHaveTextContent(SIGN_IN_STOP.copy.stillSignedIn('Dubmate')));
    expect(client.calls.find((c) => c.method === 'account.status')?.params).toMatchObject({ id: 'a1' });
    expect(screen.getByTestId('session-stopped')).not.toHaveTextContent(/has expired/);
    expect(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SIGN_IN_STOP.copy.signIn })).toBeNull();
  });

  it('the account really is signed out: one click to sign in on the account, Retry kept', async () => {
    const client = createFakeHost(status('not-signed-in'));
    const { user } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: withAccount('Not logged in · Please run /login') });
    await vi.waitFor(() => expect(screen.getByTestId('stop-reason')).toHaveTextContent(SIGN_IN_STOP.copy.signedOut('Dubmate')));
    expect(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: SIGN_IN_STOP.copy.signIn }));
  });

  it('in a popped-out window Sign in opens Accounts and starts the sign-in there (there is no terminal panel)', async () => {
    const client = createFakeHost(status('not-signed-in'));
    const { user, store } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: { ...withAccount('Not logged in · Please run /login'), windowKind: 'view' } });
    await user.click(await screen.findByRole('button', { name: SIGN_IN_STOP.copy.signIn }));
    expect(store.getState().view).toBe('settings');
    expect(store.getState().terminals).toEqual({});
    expect(Object.values(useSignIn.getState().byAccount)).toMatchObject([{ phase: 'running' }]);
  });

  it('ticket 1995: when the sign-in ends, the card looks again by itself', async () => {
    let now: SignState = 'not-signed-in';
    const client = createFakeHost({ 'account.status': () => ({ id: 'a1', state: now, checkedAt: 1 }) });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: withAccount('Not logged in · Please run /login') });
    await screen.findByRole('button', { name: SIGN_IN_STOP.copy.signIn });
    now = 'signed-in';
    act(() => { useSignIn.setState({ byAccount: { a1: { accountId: 'a1', mode: 'login', terminalId: 't1', phase: 'signed-in', startedAt: 1, endedAt: 2, shown: false } } }); });
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: SIGN_IN_STOP.copy.signIn })).toBeNull());
    act(() => { useSignIn.setState({ byAccount: {} }); });
  });

  it('a check that fails or times out never says signed out', async () => {
    const client = createFakeHost({ 'account.status': () => ({ id: 'a1', state: 'unknown' as const, problem: 'timed-out' as const, checkedAt: 1 }) });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: withAccount('API Error: 401 {"type":"error"}') });
    await vi.waitFor(() => expect(screen.getByTestId('stop-reason')).toHaveTextContent(SIGN_IN_STOP.copy.couldNotCheck('Dubmate')));
    expect(screen.getByTestId('session-stopped')).not.toHaveTextContent(/is signed out/);
  });

  it('another failure does not ask the account', () => {
    const client = createFakeHost(status('signed-in'));
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: withAccount(RAW) });
    expect(client.calls.some((c) => c.method === 'account.status')).toBe(false);
  });
});

describe('ticket 1750: a refused prompt', () => {
  const refusedState = (message: string, model: string | undefined) => {
    const st = state(message);
    st.sessions.s1 = makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: message, model: 'deepseek-v3', lastStop: { kind: 'refusal', ...(model ? { model } : {}) } });
    return st;
  };
  it('says the reason, keeps Retry and Details, offers Choose another model, and Details name the stop reason, the model in use and the raw message', async () => {
    const msg = refusalMessage('deepseek-v3', 'OpenCode');
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: refusedState(msg, 'deepseek-v3') });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent("deepseek-v3's provider refused this prompt");
    expect(screen.getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('refusal-choose-model'));
    await vi.waitFor(() => expect(useSwitcher.getState().nonce).toBeGreaterThan(0)); // the chat is opened first
    fireEvent.click(screen.getByRole('button', { name: STOP_ERROR.details }));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent(REFUSAL.stopReason);
    expect(screen.getByTestId('stop-detail')).toHaveTextContent(REFUSAL.modelLine('deepseek-v3'));
    expect(screen.getByTestId('stop-detail')).toHaveTextContent('usually its content filter');
  });
  it('ticket 1774: Retry clicked again and again sends the message once and stays busy until that send is settled', async () => {
    let settle: () => void = () => undefined;
    const client = createFakeHost({ 'session.send': () => new Promise<void>((r) => { settle = r; }) });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: refusedState(refusalMessage('deepseek-v3', 'OpenCode'), 'deepseek-v3') });
    const retry = screen.getByTestId('stop-retry');
    fireEvent.click(retry);
    fireEvent.click(retry);
    fireEvent.click(retry);
    await vi.waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1));
    expect(retry).toBeDisabled();
    settle();
    await vi.waitFor(() => expect(screen.getByTestId('stop-retry')).not.toBeDisabled());
    expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1);
  });
  it('also offers Continue in a new chat, which asks for the chat recap and sends nothing', async () => {
    const client = createFakeHost({ 'session.recap': () => ({ sessionId: 's1', kind: 'claude', firstAsks: ['hi'], lastAsks: ['hi'], lastReply: 'ok', files: { count: 0, add: 0, del: 0, paths: [] }, ticket: null, pr: null, contextTokens: null, compacted: false, transcriptPath: null, messageCount: 2 }), 'defaults.texts': () => ({}) });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: refusedState(refusalMessage('deepseek-v3', 'OpenCode'), 'deepseek-v3') });
    fireEvent.click(screen.getByTestId('refusal-continue-new'));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.recap')).toBe(true));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });
  it('a plain error that happens to say the refusal words is not a refusal (no stop was named)', () => {
    // Only the driver's own sentence from its first word is read back (IDX-1906, after a restart); the same words inside another error are not.
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(`API Error: ${refusalMessage('x', 'OpenCode')}`) });
    expect(screen.queryByTestId('refusal-choose-model')).toBeNull();
    expect(screen.queryByTestId('refusal-continue-new')).toBeNull();
  });
  it('a model name that reads like a sign-in or lost-chat message does not change the card kind', () => {
    const client = createFakeHost({});
    const msg = refusalMessage('Not signed in. Please log in', 'OpenCode');
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: refusedState(msg, 'Not signed in. Please log in') });
    expect(screen.getByTestId('refusal-choose-model')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SIGN_IN_STOP.copy.signIn })).toBeNull();
    expect(client.calls.some((c) => c.method === 'account.status')).toBe(false);
  });
  it('another error does not offer Choose another model', () => {
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.queryByTestId('refusal-choose-model')).toBeNull();
    expect(screen.queryByTestId('refusal-continue-new')).toBeNull();
  });
});

describe('ticket 1753: Dismiss clears a failed chat from Needs you', () => {
  const failedState = () => ({ ...state(RAW), attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: 5 })] });
  it('the card Dismiss clears the Needs you item through the host, folds to a quiet line, and keeps the chat and Retry', async () => {
    useDismissedErrors.setState({ bySession: {} });
    const client = createFakeHost({ 'attention.dismiss': () => undefined, 'session.send': () => undefined });
    const { store } = renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: failedState() });
    expect(waitingChats(store.getState())).toHaveLength(1);
    fireEvent.click(screen.getByTestId('stop-dismiss'));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'attention.dismiss' && (c.params as { sessionId: string }).sessionId === 's1')).toBe(true));
    expect(waitingChats(store.getState())).toHaveLength(0);
    expect(store.getState().sessions.s1).toBeDefined();
    expect(store.getState().messages.s1).toHaveLength(1);
    expect(screen.queryByTestId('session-stopped')).toBeNull();
    expect(screen.getByTestId('session-stopped-dismissed')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('session-stopped-dismissed')).getByRole('button', { name: new RegExp(`^${STOP_ERROR.retry}$`) }));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.send')).toBe(true));
  });
  it('a card whose chat is not waiting on you (no item) offers no Dismiss', () => {
    useDismissedErrors.setState({ bySession: {} });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state: state(RAW) });
    expect(screen.queryByTestId('stop-dismiss')).toBeNull();
  });
  it('the chat menu action Dismiss error is offered for a failed chat, dimmed with a reason otherwise, and runs the same dismissal', () => {
    const { store } = renderWithIdx(<div />, { client: createFakeHost({}), state: failedState() });
    const ran = vi.fn();
    const ops = { dismissError: ran } as never;
    const on = chatFacts(store.getState(), 's1', { inFront: false, resume: null })!;
    const act = buildChatActions('sidebar', on, ops).find((a) => a.id === 'dismissError')!;
    expect(act.disabled).toBe(false);
    act.run();
    expect(ran).toHaveBeenCalledTimes(1);
    const off = chatFacts(renderWithIdx(<div />, { client: createFakeHost({}), state: state(RAW) }).store.getState(), 's1', { inFront: false, resume: null })!;
    const dim = buildChatActions('sidebar', off, ops).find((a) => a.id === 'dismissError')!;
    expect(dim.disabled).toBe(true);
    expect(dim.reason).toBeTruthy();
  });
});

describe('ticket 1865: the CLI refused the sign-in', () => {
  it('offers one exit, Continue on this sign-in, and asks the host once', async () => {
    const client = createFakeHost({ 'session.continueOnSignIn': () => ({ session: makeSession({ id: 's1', projectId: 'p1', status: 'working' }), resent: true }) });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client, state: state('This session belongs to another account, so nothing was sent. Send a message to choose which account to use.') });
    expect(screen.getByTestId('stop-reason')).toHaveTextContent(SIGN_IN_SWITCH.title);
    expect(screen.queryByTestId('stop-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('stop-continue-sign-in'));
    await vi.waitFor(() => expect(client.calls.filter((c) => c.method === 'session.continueOnSignIn')).toHaveLength(1));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });
});
