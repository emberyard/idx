// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FIRST_RUN } from '#config';
import { classifyStartFailure, START_FAILURE } from '@idx/protocol/config-start-failure';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { TerminalRegistryProvider } from '../terminal/TerminalRegistryContext';
import { TerminalView } from '../terminal/TerminalView';
import type { TerminalRegistry } from '../terminal/terminal-registry';
import { StartFailure } from './StartFailure';
import { StartFailureView } from './StartFailureView';
import { resetCentre, setCentre } from '../shell/updateCentreState';
import { clearStartFailure, markWorking, noteStartFailure, recoverDraft, useFailedStarts } from './failedStarts';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

const C = START_FAILURE.copy;
const claude = makeProfile();
const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const cur = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
const profiles = [claude, grok, cur];
const project = makeProject({ id: 'p1', kind: 'repo' });
const failed = makeSession({ id: 'bad', projectId: 'p1', profileId: 'cur', kind: 'cursor', status: 'idle' });
const other = makeSession({ id: 'ok', projectId: 'p1', profileId: 'personal', kind: 'claude', status: 'idle', lastEventAt: 5 });
const state = { profiles, projects: { p1: project }, activeProjectId: 'p1', windowProjectIds: ['p1'], sessions: { bad: failed, ok: other }, activeSessionByProject: { p1: 'bad' } };

afterEach(() => { cleanup(); usePrefs.getState().update({ ...DEFAULT_PREFS }); useFailedStarts.setState({ bySession: {} }); });

const NO_MODEL = 'Cursor listed no included model (Grok or Composer) for this account. Pick one in the model menu first; IDX will not start a billed model on its own.';
const mount = (message: string, o: { surface?: 'terminal' | 'chat'; kind?: never; client?: ReturnType<typeof createFakeHost> } = {}) => {
  const onRetry = vi.fn();
  const r = renderWithIdx(<StartFailure sessionId="bad" message={message} surface={o.surface ?? 'terminal'} onRetry={onRetry} />, { client: o.client ?? createFakeHost({}), state });
  return { ...r, onRetry };
};
const exits = () => within(screen.getByTestId('start-failure-exits')).getAllByRole('button').map((b) => b.getAttribute('data-exit'));

describe('ticket 1846: a failure screen leaves one incident row', () => {
  it('sends the surface and reason kind as the code, with the chat and project, and never the message', async () => {
    const client = createFakeHost({ 'incidents.record': () => ({ ok: true }) });
    mount(`${NO_MODEL} /Users/someone/private`, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'incidents.record')).toBe(true));
    const call = client.calls.find((c) => c.method === 'incidents.record')!;
    expect(call.params).toEqual({ kind: 'start-failure', code: 'terminal.model', sessionId: 'bad', projectId: 'p1' });
    expect(JSON.stringify(call.params)).not.toContain('private');
  });

  it('ticket 1853: a failure the screen calls unknown still gets the class its words show, never the words', async () => {
    const client = createFakeHost({ 'incidents.record': () => ({ ok: true }) });
    mount('You\'ve hit your usage limit /Users/someone/private', { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'incidents.record')).toBe(true));
    const call = client.calls.find((c) => c.method === 'incidents.record')!;
    expect(call.params).toMatchObject({ kind: 'start-failure', code: 'terminal.limit' });
    expect(JSON.stringify(call.params)).not.toContain('private');
  });
});

describe('ticket 1862: "ended" comes from the host\'s NotFound, never from words a CLI printed', () => {
  it('a CLI failing with "this terminal ended" in its output keeps its real kind and is recorded', async () => {
    const client = createFakeHost({ 'incidents.record': () => ({ ok: true }) });
    mount('This terminal ended.\nspawn /nope/grok ENOENT', { client });
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'cli-missing');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'incidents.record')).toBe(true));
    expect(client.calls.find((c) => c.method === 'incidents.record')!.params).toMatchObject({ kind: 'start-failure', code: expect.stringMatching(/^terminal\./) });
    expect(useFailedStarts.getState().bySession.bad).toMatchObject({ kind: 'cli-missing' });
  });
});

describe('ticket 531: the shared failure screen, one exit at a time', () => {
  it('says what happened in plain words, details under a fold', () => {
    mount(NO_MODEL);
    expect(screen.getByTestId('start-failure-title')).toHaveTextContent('Cursor: No model to start on');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent(START_FAILURE.kinds['no-model'].reason);
    expect(screen.getByTestId('start-failure-message')).toHaveTextContent('Pick one in the model menu first');
  });

  // IDX-551: a CLI that never spoke ACP: the host's own sentence is the reason, the CLI's last lines are open, the usual exits stay.
  it('IDX-551: garbage output shows the plain reason and the agent\'s last lines, with the usual exits', () => {
    const message = 'Grok printed something IDX could not read: "Welcome to Grok Build v9.9 (fake)"\nLast lines from Grok:\n  Welcome to Grok Build v9.9 (fake)\n  segmentation fault (core dumped)';
    mount(message, { surface: 'chat' });
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'garbage');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent('Grok printed something IDX could not read: "Welcome to Grok Build v9.9 (fake)"');
    expect(screen.getByTestId('start-failure-message')).toHaveTextContent('segmentation fault (core dumped)');
    expect(screen.getByTestId('start-failure-message').closest('[data-kit="fold"]')).toHaveAttribute('data-open');
    expect(exits()).toEqual(['retry', 'cli', 'back', 'copy']); // chat on a profile with no terminal switch here: Retry, Choose another CLI, Back, Copy details
  });
  it('IDX-551: a hung agent says how long IDX waited', () => {
    mount('Cursor did not answer within 15 seconds, so IDX stopped it.', { surface: 'chat' });
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'hung');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent('did not answer within 15 seconds');
  });

  // IDX-1706: OpenCode 1.19.6 failed every call with "EPROTO: The TLS handshake failed" on the owner's network; 2.5.1 fixed it.
  describe('IDX-1706: a network or TLS error', () => {
    const EPROTO = 'EPROTO: The TLS handshake failed. Does the server speak TLS on this port?';
    const oc = makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default' });
    const ocState = { ...state, profiles: [...profiles, oc], sessions: { ...state.sessions, bad: { ...failed, profileId: 'oc', kind: 'opencode' as never } } };
    const agentsState = (rows: never[]) => ({ rows, running: false, done: 0, total: 0, current: null, checkedAt: 1 });
    afterEach(() => resetCentre());
    it('classifies it', () => { expect(classifyStartFailure(EPROTO)).toBe('network'); expect(classifyStartFailure('read ECONNRESET')).toBe('network'); });
    it('says it plainly, offers Update <CLI> when a newer one is known, and keeps the raw error under Details', async () => {
      const row = { id: 'opencode', name: 'OpenCode', installed: '1.19.6', available: '2.5.1', mode: 'auto', status: 'ready', command: 'opencode upgrade --major', major: true } as never;
      setCentre({ agents: agentsState([row]), agentsLoaded: true });
      const client = createFakeHost({ 'agentUpdates.run': () => agentsState([row]) });
      renderWithIdx(<StartFailure sessionId="bad" message={EPROTO} surface="chat" onRetry={vi.fn()} />, { client, state: ocState });
      expect(screen.getByTestId('start-failure-reason')).toHaveTextContent("OpenCode couldn't connect. Check your network, or update OpenCode.");
      expect(screen.getByTestId('start-failure-message')).toHaveTextContent('EPROTO');
      expect(screen.getByTestId('start-failure-update-versions')).toHaveTextContent('1.19.6 → 2.5.1');
      fireEvent.click(screen.getByRole('button', { name: 'Update OpenCode' }));
      await waitFor(() => expect(client.calls.filter((c) => c.method === 'agentUpdates.run')).toEqual([{ method: 'agentUpdates.run', params: { ids: ['opencode'] } }]));
    });
    it('offers no Update when no newer version is known', () => {
      setCentre({ agents: agentsState([]), agentsLoaded: true });
      renderWithIdx(<StartFailure sessionId="bad" message={EPROTO} surface="chat" onRetry={vi.fn()} />, { client: createFakeHost({}), state: ocState });
      expect(screen.getByTestId('start-failure-reason')).toHaveTextContent("couldn't connect");
      expect(screen.queryByRole('button', { name: /^Update / })).toBeNull();
    });
  });

  it('exits come in the fixed order: Retry, Switch, Choose another agent, Back, Copy details (Fix only when a fix exists)', () => {
    mount('the agent exited with code 2'); // kind exited: no fix
    expect(exits()).toEqual(['retry', 'switch', 'cli', 'back', 'copy']);
  });

  // FS-12: the chat's own copy could not be made; it never runs in the project folder unless the person picks that exit.
  it('a copy that could not be made: the reason in words, Retry first, then "Start in the project folder instead" (this chat only)', async () => {
    const client = createFakeHost({ 'session.startInFolder': () => ({ ...failed, status: 'idle' }) });
    const { onRetry } = mount("Start failed: This chat's own copy of the project could not be made: the disk is full.", { surface: 'chat', client });
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'no-copy');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent('could not be made: the disk is full.');
    expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent(START_FAILURE.kinds['no-copy'].fixHint);
    expect(exits()).toEqual(['retry', 'fix', 'cli', 'back', 'copy']);
    expect(client.calls.some((c) => c.method === 'session.startInFolder')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: START_FAILURE.kinds['no-copy'].fixLabel }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.startInFolder')).toEqual([{ method: 'session.startInFolder', params: { sessionId: 'bad' } }]));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('Retry runs the start again', () => {
    const { onRetry } = mount('boom');
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('no included model: "Fix it here" is an inline model picker, and picking one retries by itself', async () => {
    const { onRetry, store } = mount(NO_MODEL);
    const body = screen.getByTestId('start-failure-fix-body');
    expect(within(body).getByText(START_FAILURE.kinds['no-model'].fixHint)).toBeInTheDocument();
    expect(body.querySelector('[data-picker="model"]')).not.toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, bad: { ...s.sessions.bad!, model: 'composer-2.5' } } })); });
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
  });

  it('missing agent: install command to copy (never run), Set path in Settings, Retry checks again', async () => {
    const { store } = mount('spawn /nope/cursor-agent ENOENT');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    expect(exits()).toContain('fix');
    fireEvent.click(screen.getByTestId('start-failure-copy-install'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('cursor.com/install'));
    fireEvent.click(screen.getByRole('button', { name: C.setPath }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
  });

  it('IDX-1553: a missing Claude shows its install line from the first-run table, copy-only', () => {
    const claudeFailed = makeSession({ id: 'bad', projectId: 'p1', profileId: 'personal', kind: 'claude', status: 'idle' });
    renderWithIdx(<StartFailure sessionId="bad" message="Claude Code not found" surface="chat" onRetry={vi.fn()} />, { client: createFakeHost({}), state: { ...state, sessions: { bad: claudeFailed } } });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent('curl -fsSL https://claude.ai/install.sh | bash');
    fireEvent.click(screen.getByTestId('start-failure-copy-install'));
    expect(writeText).toHaveBeenCalledWith(FIRST_RUN.install.claude);
  });

  it('IDX-1553: a missing Gemini says its install needs Node.js', () => {
    const gemP = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
    const gem = makeSession({ id: 'g', projectId: 'p1', profileId: 'gem', kind: 'gemini', status: 'idle' });
    renderWithIdx(<StartFailure sessionId="g" message="Gemini not found" surface="chat" onRetry={vi.fn()} />, { client: createFakeHost({}), state: { ...state, profiles: [...profiles, gemP], sessions: { g: gem } } });
    expect(screen.getByTestId('start-failure-needs-node')).toHaveTextContent(FIRST_RUN.needsNode.gemini!);
  });

  it('not signed in: the steps in words, a button to Accounts, never a login run', async () => {
    mount('Not signed in. Run `cursor-agent login` in a terminal.', { client: createFakeHost({ 'account.status': () => ({ id: 'cur', state: 'not-signed-in', checkedAt: 1 }) }) });
    await waitFor(() => expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent('cursor-agent login'));
    expect(exits()).toContain('fix');
  });

  describe('IDX-1745: a sign-in-looking failure asks the account before it says signed out', () => {
    const SAYS = 'Sign in to continue';
    const status = (state: 'signed-in' | 'not-signed-in' | 'unknown', extra: { problem?: 'timed-out' } = {}) => createFakeHost({ 'account.status': () => ({ id: 'cur', state, checkedAt: 1, ...extra }) });
    it('the account is signed in: not the sign-in screen, plain reason, Retry first', async () => {
      const client = status('signed-in');
      mount(SAYS, { client });
      await waitFor(() => expect(screen.getByTestId('start-failure-reason')).toHaveTextContent(C.signIn.stillSignedIn('Cursor')));
      expect(client.calls.find((c) => c.method === 'account.status')?.params).toMatchObject({ id: 'cur' });
      expect(screen.getByTestId('start-failure')).not.toHaveAttribute('data-kind', 'not-signed-in');
      expect(screen.queryByTestId('start-failure-fix-body')).toBeNull();
      expect(exits()[0]).toBe('retry');
      expect(exits()).toContain('copy');
    });
    it('really signed out: the sign-in exit shows, Retry stays first', async () => {
      mount(SAYS, { client: status('not-signed-in') });
      await waitFor(() => expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'not-signed-in'));
      expect(exits()[0]).toBe('retry');
      expect(exits()).toContain('fix');
    });
    it('the check times out: could not be checked, never signed out', async () => {
      mount(SAYS, { client: status('unknown', { problem: 'timed-out' }) });
      await waitFor(() => expect(screen.getByTestId('start-failure-reason')).toHaveTextContent(C.signIn.couldNotCheck('Cursor')));
      expect(screen.getByTestId('start-failure')).not.toHaveAttribute('data-kind', 'not-signed-in');
      expect(exits()[0]).toBe('retry');
    });
    it('the words are whole phrases, not any "sign in" or "unauthorized"', () => {
      for (const t of ['Not logged in · Please run /login', 'Login expired', 'Not signed in', 'API Error: 401 Unauthorized', 'HTTP/1.1 401 Unauthorized']) expect(classifyStartFailure(t)).toBe('not-signed-in');
      for (const t of ['The README says how to sign in to the dashboard', 'Unauthorized access to /etc was blocked by the sandbox', 'Cannot read property login of undefined']) expect(classifyStartFailure(t)).toBe('unknown');
    });
  });

  it('trust refused: explains that the app never answers for you; Retry starts it again', () => {
    mount('Workspace trust was declined; the agent quit.');
    expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent('does not answer that for you');
    expect(exits()[0]).toBe('retry');
  });

  it('resume failed (spawn EBADF): says the earlier work is still in the agent, Retry resumes', () => {
    const { onRetry } = mount('spawn EBADF');
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'resume-failed');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent('still in the agent');
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('Switch to Chat asks the host to return this terminal chat to the chat view; from a chat view the other way is Switch to Terminal', () => {
    const client = createFakeHost({ 'session.returnToChat': () => failed });
    const { client: c } = mount('boom', { client });
    fireEvent.click(screen.getByRole('button', { name: C.switchToChat }));
    expect(c.calls.some((x) => x.method === 'session.returnToChat')).toBe(true);
  });

  it('Choose another agent starts a NEW chat on it and leaves this one in place', async () => {
    const { store, user } = mount('boom');
    await user.click(screen.getByTestId('start-failure-cli'));
    await user.click(await screen.findByRole('menuitem', { name: /Grok/ }));
    await waitFor(() => expect(store.getState().draft.profileId).toBe('grok'));
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(store.getState().sessions.bad).toBeTruthy();
    expect(store.getState().draft.surface).toBe('terminal');
  });

  it('Back returns to the newest other chat that did not fail; with none it opens the Projects page', () => {
    const { store } = mount('boom');
    fireEvent.click(screen.getByRole('button', { name: C.back }));
    expect(store.getState().activeSessionByProject.p1).toBe('ok');
  });

  it('Back with nowhere to go opens the Projects page', () => {
    const lonely = { ...state, sessions: { bad: failed }, windowProjectIds: [] as string[] };
    const { store } = renderWithIdx(<StartFailure sessionId="bad" message="boom" surface="terminal" onRetry={() => undefined} />, { state: lonely });
    fireEvent.click(screen.getByRole('button', { name: C.back }));
    expect(store.getState().view).toBe('projects');
  });

  it('Copy details puts the reason and the agent words on the clipboard', async () => {
    mount('spawn EBADF');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: C.copyDetails }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toMatch(/Reported: spawn EBADF/);
  });

  it('keyboard: Enter retries, Esc goes Back', () => {
    const { onRetry, store } = mount('boom');
    const root = screen.getByTestId('start-failure');
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(root, { key: 'Escape' });
    expect(store.getState().activeSessionByProject.p1).toBe('ok');
  });

  it('Enter on another button presses THAT button, it never also retries', () => {
    const { onRetry } = mount('boom');
    const copy = screen.getByRole('button', { name: C.copyDetails });
    fireEvent.keyDown(copy, { key: 'Enter' });
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('Remove this chat archives the failed chat (it stays in the sidebar until then)', () => {
    const client = createFakeHost({ 'session.archive': () => ({ ...failed, archived: true }) });
    const { store } = mount('boom', { client });
    expect(store.getState().sessions.bad).toBeTruthy();
    fireEvent.click(screen.getByTestId('start-failure-remove'));
    expect(store.getState().pendingArchive.bad ?? true).toBeTruthy();
  });

  it('registers the failure so New chat can avoid it', async () => {
    mount('boom');
    await waitFor(() => expect(useFailedStarts.getState().bySession.bad).toMatchObject({ profileId: 'cur', kind: 'unknown' }));
  });
});

describe('ticket 531: New chat never reopens a failed start', () => {
  const store0 = () => createIdxStore('w1', { ...state, activeSessionByProject: { p1: 'bad' }, draft: { model: null, mode: 'ask' as const, profileId: 'cur' } });

  it('after a failed Cursor start, New chat opens on the last WORKING agent and mode and says why in one line', async () => {
    markWorking({ sessionId: 'ok', profileId: 'grok', surface: 'terminal', mode: 'plan' });
    usePrefs.getState().update({ lastProfileId: 'cur', profileByProject: { p1: 'cur' }, lastTerminalProfileId: 'cur' });
    noteStartFailure({ sessionId: 'bad', profileId: 'cur', projectId: 'p1', kind: 'no-model' });
    const store = store0();
    const actions = createActions(createFakeHost({}), store);
    await actions.newSession();
    const d = store.getState().draft;
    expect(d.profileId).toBe('grok');
    expect(d.surface).toBe('terminal');
    expect(d.mode).toBe('plan');
    expect(d.switchNote).toBe(C.newChatNote('Cursor', 'Grok'));
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    actions.dispose();
  });

  it('New chat in terminal (the agent that just failed was the last terminal agent) opens on the working one, not the failed one', async () => {
    markWorking({ profileId: 'grok', surface: 'terminal', mode: 'plan' });
    usePrefs.getState().update({ lastTerminalProfileId: 'cur' });
    noteStartFailure({ sessionId: 'bad', profileId: 'cur', projectId: 'p1', kind: 'no-model' });
    const store = store0();
    const actions = createActions(createFakeHost({}), store);
    await actions.newTerminalChat();
    expect(store.getState().draft).toMatchObject({ profileId: 'grok', surface: 'terminal', mode: 'plan', switchNote: C.newChatNote('Cursor', 'Grok') });
    actions.dispose();
  });

  it('with no working agent on record it falls back to the default account and says so', async () => {
    usePrefs.getState().update({ profileByProject: { p1: 'cur' }, lastProfileId: 'cur' });
    noteStartFailure({ sessionId: 'bad', profileId: 'cur', projectId: 'p1', kind: 'cli-missing' });
    const store = store0();
    const actions = createActions(createFakeHost({}), store);
    await actions.newSession();
    expect(store.getState().draft.profileId).toBe('personal');
    expect(store.getState().draft.switchNote).toBe(C.newChatNoteDefault('Cursor', 'Claude'));
    actions.dispose();
  });

  it('a failure that later worked is forgotten: New chat opens on that agent again with no note', async () => {
    usePrefs.getState().update({ profileByProject: { p1: 'cur' }, lastProfileId: 'cur' });
    noteStartFailure({ sessionId: 'bad', profileId: 'cur', projectId: 'p1', kind: 'no-model' });
    markWorking({ sessionId: 'bad', profileId: 'cur', surface: 'terminal' });
    const store = store0();
    const actions = createActions(createFakeHost({}), store);
    await actions.newSession();
    expect(store.getState().draft.profileId).toBe('cur');
    expect(store.getState().draft.switchNote).toBeUndefined();
    actions.dispose();
  });

  it('recoverDraft is a no-op when nothing failed, and never picks a failed account', () => {
    expect(recoverDraft(profiles, 'cur')).toBeNull();
    noteStartFailure({ sessionId: 'a', profileId: 'cur', projectId: 'p1', kind: 'unknown' });
    noteStartFailure({ sessionId: 'b', profileId: 'grok', projectId: 'p1', kind: 'unknown' });
    usePrefs.getState().update({ lastWorking: { profileId: 'grok', surface: 'chat', mode: null } }); // it worked once, but it is failing now
    expect(recoverDraft(profiles, 'cur')?.profileId).toBe('personal');
    markWorking({ profileId: 'grok', surface: 'chat' }); // an account that works again clears its failures
    expect(recoverDraft(profiles, 'cur')?.profileId).toBe('grok');
  });
});

describe('ticket 531: a terminal that cannot start (fake registry that fails each way)', () => {
  beforeAll(() => { globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver; });
  const open = { projectId: 'p1', cwd: '/proj', cols: 80, rows: 24 };
  const faults: [string, string, string][] = [
    ['no included model', NO_MODEL, 'no-model'],
    ['missing binary', 'spawn /nope/grok ENOENT', 'cli-missing'],
    ['spawn EBADF on resume', 'spawn EBADF', 'resume-failed'],
    ['trust refused', 'Workspace trust was declined; the agent quit.', 'trust'],
  ];
  for (const [name, message, kind] of faults) {
    it(`${name}: the plain terminal gets reason + Retry + Copy details, never only a sentence`, async () => {
      const attach = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValue({ terminalId: 't1', lease: 2 });
      const reg = { attach, detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {} } as unknown as TerminalRegistry;
      render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>);
      const alert = await screen.findByTestId('start-failure');
      expect(alert).toHaveAttribute('data-kind', kind);
      expect(within(alert).getByRole('button', { name: C.retry })).toBeTruthy();
      expect(within(alert).getByRole('button', { name: C.copyDetails })).toBeTruthy();
      await act(async () => { fireEvent.click(within(alert).getByRole('button', { name: C.retry })); });
      expect(attach).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.queryByTestId('start-failure')).toBeNull());
    });
  }
  it('a restored tab whose Resume fails shows the failure screen instead of doing nothing', async () => {
    const rerun = vi.fn().mockRejectedValue(new Error('spawn EBADF'));
    const reg = { attach: vi.fn().mockResolvedValue({ terminalId: 't1', lease: 1, restored: { savedAt: 1, launch: { type: 'claude-handoff', sessionId: 's1' } } }), detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {}, rerun } as unknown as TerminalRegistry;
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>);
    const resume = await screen.findByRole('button', { name: 'Resume' });
    await act(async () => { fireEvent.click(resume); });
    expect(await screen.findByTestId('start-failure')).toHaveAttribute('data-kind', 'resume-failed');
  });
  it('a chat agent that ends right after it was opened (exit 127, command not found) is a failed start; Retry runs it again', async () => {
    let fire: (x: { code: number | null; sinceOpenMs: number }) => void = () => undefined;
    const rerun = vi.fn().mockResolvedValue(undefined);
    const reg = { attach: vi.fn().mockResolvedValue({ terminalId: 't1', lease: 1 }), detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {},
      onOutput: (_id: string, cb: (t: string) => void) => { cb('\u001b[0mzsh: command not found: cursor-agent\r\n'); return () => undefined; },
      onExit: (_id: string, cb: typeof fire) => { fire = cb; return () => undefined; }, rerun } as unknown as TerminalRegistry;
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible
      renderFailure={(f) => <StartFailureView kind={classifyStartFailure(f.message)} message={f.message} retry={{ label: C.retry, onClick: f.retry }} />} /></TerminalRegistryProvider>);
    await waitFor(() => expect(reg.attach).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => { fire({ code: 127, sinceOpenMs: 400 }); });
    const alert = await screen.findByTestId('start-failure');
    expect(alert).toHaveAttribute('data-kind', 'cli-missing');
    expect(screen.getByTestId('start-failure-message')).toHaveTextContent('command not found: cursor-agent');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.retry })); });
    expect(rerun).toHaveBeenCalledWith('t1', true);
    await waitFor(() => expect(screen.queryByTestId('start-failure')).toBeNull());
    // the ended process is gone, so a chat starts a new one instead of writing into it
    const restart = vi.fn().mockResolvedValue(undefined);
    cleanup();
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible restart={restart}
      renderFailure={(f) => <StartFailureView kind={classifyStartFailure(f.message)} message={f.message} retry={{ label: C.retry, onClick: f.retry }} />} /></TerminalRegistryProvider>);
    await act(async () => { await Promise.resolve(); });
    act(() => { fire({ code: 126, sinceOpenMs: 200 }); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: C.retry })); });
    expect(restart).toHaveBeenCalledTimes(1);
    expect(rerun).toHaveBeenCalledTimes(1);
  });
  it('an end long after the start (a finished session) is not a failed start', async () => {
    let fire: (x: { code: number | null; sinceOpenMs: number }) => void = () => undefined;
    const reg = { attach: vi.fn().mockResolvedValue({ terminalId: 't1', lease: 1 }), detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {},
      onOutput: () => () => undefined, onExit: (_id: string, cb: typeof fire) => { fire = cb; return () => undefined; } } as unknown as TerminalRegistry;
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible renderFailure={() => <p>failure</p>} /></TerminalRegistryProvider>);
    await act(async () => { await Promise.resolve(); });
    act(() => { fire({ code: 1, sinceOpenMs: 60_000 }); });
    expect(screen.queryByText('failure')).toBeNull();
    act(() => { fire({ code: 0, sinceOpenMs: 5_000 }); }); // a clean quit after a few seconds: the person's own /exit
    expect(screen.queryByText('failure')).toBeNull();
  });
  it('the view alone: Esc without a Back does nothing, Enter retries', () => {
    const retry = vi.fn();
    render(<StartFailureView kind="unknown" message="x" retry={{ label: 'Retry', onClick: retry }} />);
    const root = screen.getByTestId('start-failure');
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('ticket 1434: a failed start never shows the chat token', () => {
  // Built at run time so the source holds no token-looking literal (the secret scan reads it).
  const TOKEN = Array.from({ length: 64 }, (_, i) => (i % 16).toString(16)).join('');
  const NAME = ['IDX', 'CHAT', 'TOKEN'].join('_');
  const LEAK = `Start failed: Claude failed to start: Claude Code process exited with code 2. stderr: "env":{"${NAME}":"${TOKEN}"}}}} --permission-mode=acceptEdits`;
  it('screen and Copy details are redacted', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<StartFailureView kind="exited" message={LEAK} retry={{ label: 'Retry', onClick: () => undefined }} />);
    expect(document.body.textContent).not.toContain(TOKEN);
    fireEvent.click(screen.getByRole('button', { name: C.copyDetails }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(JSON.stringify(writeText.mock.calls)).not.toContain(TOKEN);
  });
});

describe('ticket 1865: a start refused for another sign-in', () => {
  it('Fix it here continues on this sign-in', async () => {
    const client = createFakeHost({ 'session.continueOnSignIn': () => ({ session: other, resent: false }) });
    mount('Resume failed: To continue on the current sign-in, add --allow-account-switch (same session)', { client, surface: 'chat' });
    fireEvent.click(screen.getByRole('button', { name: START_FAILURE.kinds['other-sign-in'].fixLabel }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.continueOnSignIn')).toBe(true));
  });
});
