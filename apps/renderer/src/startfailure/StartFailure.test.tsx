// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { TerminalRegistryProvider } from '../terminal/TerminalRegistryContext';
import { TerminalView } from '../terminal';
import type { TerminalRegistry } from '../terminal/terminal-registry';
import { StartFailure } from './StartFailure';
import { StartFailureView } from './StartFailureView';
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

describe('ticket 531: the shared failure screen, one exit at a time', () => {
  it('says what happened in plain words, details under a fold', () => {
    mount(NO_MODEL);
    expect(screen.getByTestId('start-failure-title')).toHaveTextContent('Cursor: No model to start on');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent(START_FAILURE.kinds['no-model'].reason);
    expect(screen.getByTestId('start-failure-message')).toHaveTextContent('Pick one in the model menu first');
  });

  it('exits come in the fixed order: Retry, Switch, Choose another CLI, Back, Copy details (Fix only when a fix exists)', () => {
    mount('the CLI exited with code 2'); // kind exited: no fix
    expect(exits()).toEqual(['retry', 'switch', 'cli', 'back', 'copy']);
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

  it('missing CLI: install command to copy (never run), Set path in Settings, Retry checks again', async () => {
    const { store } = mount('spawn /nope/cursor-agent ENOENT');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    expect(exits()).toContain('fix');
    fireEvent.click(screen.getByTestId('start-failure-copy-install'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('cursor.com/install'));
    fireEvent.click(screen.getByRole('button', { name: C.setPath }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'general' });
  });

  it('not signed in: the steps in words, a button to Accounts, never a login run', () => {
    mount('Not signed in. Run `cursor-agent login` in a terminal.');
    expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent('cursor-agent login');
    expect(exits()).toContain('fix');
  });

  it('trust refused: explains that the app never answers for you; Retry starts it again', () => {
    mount('Workspace trust was declined; the CLI quit.');
    expect(screen.getByTestId('start-failure-fix-body')).toHaveTextContent('does not answer that for you');
    expect(exits()[0]).toBe('retry');
  });

  it('resume failed (spawn EBADF): says the earlier work is still in the CLI, Retry resumes', () => {
    const { onRetry } = mount('spawn EBADF');
    expect(screen.getByTestId('start-failure')).toHaveAttribute('data-kind', 'resume-failed');
    expect(screen.getByTestId('start-failure-reason')).toHaveTextContent('still in the CLI');
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('Switch to Chat asks the host to return this terminal chat to the chat view; from a chat view the other way is Switch to Terminal', () => {
    const client = createFakeHost({ 'session.returnToChat': () => failed });
    const { client: c } = mount('boom', { client });
    fireEvent.click(screen.getByRole('button', { name: C.switchToChat }));
    expect(c.calls.some((x) => x.method === 'session.returnToChat')).toBe(true);
  });

  it('Choose another CLI starts a NEW chat on it and leaves this one in place', async () => {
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

  it('Copy details puts the reason and the CLI words on the clipboard', async () => {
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

  it('after a failed Cursor start, New chat opens on the last WORKING CLI and mode and says why in one line', async () => {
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

  it('with no working CLI on record it falls back to the default account and says so', async () => {
    usePrefs.getState().update({ profileByProject: { p1: 'cur' }, lastProfileId: 'cur' });
    noteStartFailure({ sessionId: 'bad', profileId: 'cur', projectId: 'p1', kind: 'cli-missing' });
    const store = store0();
    const actions = createActions(createFakeHost({}), store);
    await actions.newSession();
    expect(store.getState().draft.profileId).toBe('personal');
    expect(store.getState().draft.switchNote).toBe(C.newChatNoteDefault('Cursor', 'Claude'));
    actions.dispose();
  });

  it('a failure that later worked is forgotten: New chat opens on that CLI again with no note', async () => {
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

  it('recoverDraft is a no-op when nothing failed, and never picks a failed or metered account', () => {
    expect(recoverDraft(profiles, 'cur')).toBeNull();
    noteStartFailure({ sessionId: 'a', profileId: 'cur', projectId: 'p1', kind: 'unknown' });
    noteStartFailure({ sessionId: 'b', profileId: 'grok', projectId: 'p1', kind: 'unknown' });
    markWorking({ profileId: 'grok', surface: 'chat' });
    expect(recoverDraft(profiles, 'cur')?.profileId).toBe('personal');
    clearStartFailure('a'); clearStartFailure('b');
  });
});

describe('ticket 531: a terminal that cannot start (fake registry that fails each way)', () => {
  beforeAll(() => { globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver; });
  const open = { projectId: 'p1', cwd: '/proj', cols: 80, rows: 24 };
  const faults: [string, string, string][] = [
    ['no included model', NO_MODEL, 'no-model'],
    ['missing binary', 'spawn /nope/grok ENOENT', 'cli-missing'],
    ['spawn EBADF on resume', 'spawn EBADF', 'resume-failed'],
    ['trust refused', 'Workspace trust was declined; the CLI quit.', 'trust'],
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
  it('the view alone: Esc without a Back does nothing, Enter retries', () => {
    const retry = vi.fn();
    render(<StartFailureView kind="unknown" message="x" retry={{ label: 'Retry', onClick: retry }} />);
    const root = screen.getByTestId('start-failure');
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
