import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CLAUDE_CLI, SEND_HOLD, SEND_LATENCY } from '#config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { ClaudeCheck } from '../host/rpc';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { NEW_CHAT_TITLE } from '../home/HomeHero';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');

const missing: ClaudeCheck = { found: false, signedIn: null, tried: ['/Users/me/.local/bin/claude'], error: CLAUDE_CLI.notFoundMessage };
const notFound = () => new RpcError(RpcErrorCode.ClaudeNotFound, CLAUDE_CLI.notFoundMessage, missing);
const png = () => Object.assign(new File(['x'], 'image.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
const inProject = {
  windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'site' }) },
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
};

describe('IDX-46: a missing Claude Code never loses the prompt', () => {
  it('Home: quick start fails → the prompt and its attachment are back in the composer, Home stays, the notice says how to fix it', async () => {
    const { user, client, store } = renderWithIdx(<ChatView />);
    let found = false;
    client.handlers['claude.check'] = () => (found ? { found: true, path: '/opt/homebrew/bin/claude', source: 'common', version: '2.1.295', signedIn: true, tried: [] } : missing);
    client.handlers['session.quickStart'] = () => Promise.reject(notFound());
    fireEvent.paste(box(), { clipboardData: { files: [png()], types: ['Files'] } });
    await screen.findByRole('img', { name: 'paste-1.png' });
    await user.type(box(), 'build a todo app{Enter}');
    await waitFor(() => expect(box().value).toBe('build a todo app'));
    expect(screen.getByRole('img', { name: 'paste-1.png' })).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(store.getState().activeProjectId).toBeNull();
    expect(screen.getByRole('heading', { name: NEW_CHAT_TITLE })).toBeInTheDocument();
    // Home's pre-flight re-checks and shows the one notice (no toast, no second notice in the composer).
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(CLAUDE_CLI.notFoundMessage);
    expect(screen.getAllByTestId('claude-setup-notice')).toHaveLength(1);
    expect(store.getState().claudeCheckNonce).toBe(1);
    await user.click(within(notice).getByRole('button', { name: 'Install Claude' }));
    expect(pm().openExternal).toHaveBeenCalledWith(CLAUDE_CLI.installDocsUrl);
    await user.click(within(notice).getByRole('button', { name: 'Set path in Settings' }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
    act(() => { store.setState({ view: 'chat' }); });
    // Installed meanwhile: Check again → calm line; Enter sends the kept prompt.
    found = true;
    client.handlers['session.quickStart'] = () => ({ project: makeProject({ id: 'c1', kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: 'c1' }) });
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Check again' }));
    // IDX-475: fine = hidden.
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByTestId('claude-preflight')).toBeNull();
    await user.type(box(), '{Enter}');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ sessionId: 'sq', text: 'build a todo app' }));
  });

  it('in a project: send fails → prompt kept, inline notice with Install / Settings / Try again; Try again resends', async () => {
    const { user, client } = renderWithIdx(<ChatView />, { state: inProject });
    client.handlers['session.create'] = () => makeSession({ id: 's1', projectId: 'p1' });
    let fail = true;
    client.handlers['session.send'] = () => (fail ? Promise.reject(notFound()) : undefined as never);
    await user.type(box(), 'fix the header{Enter}');
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Claude not found — install it or set its path in Settings');
    expect(box().value).toBe('fix the header');
    for (const name of ['Install Claude', 'Set path in Settings', 'Try again']) expect(within(notice).getByRole('button', { name })).toBeInTheDocument();
    fail = false;
    await user.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(2));
    expect(client.calls.filter((c) => c.method === 'session.send')[1]?.params).toMatchObject({ text: 'fix the header' });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(box().value).toBe('');
  });

  it('ticket 663: any other send failure keeps the prompt as a bubble marked not sent, with Retry (no setup notice)', async () => {
    const { user, client } = renderWithIdx(<ChatView />, { state: inProject });
    client.handlers['session.create'] = () => makeSession({ id: 's1', projectId: 'p1' });
    client.handlers['session.send'] = () => Promise.reject(new RpcError(RpcErrorCode.Conflict, 'Resume failed: disk full'));
    await user.type(box(), 'keep me{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: SEND_LATENCY.copy.retry })).toBeInTheDocument());
    expect(screen.getByText('keep me')).toBeInTheDocument();
    expect(box().value).toBe('');
    expect(screen.queryByTestId('claude-setup-notice')).toBeNull();
  });
});

describe('IDX-47: Home pre-flight', () => {
  it('signed out: Sign in runs `claude auth login` in a built-in terminal (a sandbox hosts it on Home)', async () => {
    const { createFakeHost } = await import('../test/fakeHost');
    const client = createFakeHost({
      'claude.check': () => ({ found: true, path: '/opt/homebrew/bin/claude', source: 'common', version: '2.1.295', signedIn: false, tried: [] }),
      'project.createSandbox': () => makeProject({ id: 'sb', kind: 'sandbox' }),
    });
    const { user, store } = renderWithIdx(<ChatView />, { client });
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('not signed in');
    expect(notice).toHaveTextContent('2.1.295');
    await user.click(within(notice).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(store.getState().terminals.sb).toHaveLength(1));
    expect(store.getState().terminals.sb?.[0]?.launch).toEqual({ type: 'command', file: '/opt/homebrew/bin/claude', args: ['auth', 'login'] });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
    expect(store.getState().activeProjectId).toBe('sb');
  });

  it('signed in shows nothing (IDX-475: hidden when fine); nothing while checking', async () => {
    const { createFakeHost } = await import('../test/fakeHost');
    let release: (c: ClaudeCheck) => void = () => {};
    const client = createFakeHost({ 'claude.check': () => new Promise<ClaudeCheck>((r) => { release = r; }) });
    renderWithIdx(<ChatView />, { client });
    expect(screen.queryByTestId('claude-preflight')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { release({ found: true, path: '/x', source: 'common', version: '2.1.295', signedIn: true, tried: [] }); });
    // IDX-475: fine = hidden.
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByTestId('claude-preflight')).toBeNull();
  });

  it('a failed check is shown even when Claude chats already exist, without the raw paths (they live in Diagnostics)', async () => {
    const { createFakeHost } = await import('../test/fakeHost');
    const client = createFakeHost({ 'claude.check': () => missing });
    renderWithIdx(<ChatView />, { client, state: { sessions: { s1: makeSession({ id: 's1', kind: 'claude' }) } } });
    const notice = await screen.findByTestId('claude-setup-notice');
    expect(notice).toHaveTextContent(CLAUDE_CLI.notFoundMessage);
    expect(notice).not.toHaveTextContent(missing.tried[0]!);
    expect(notice).not.toHaveTextContent(/Checked /);
    expect(within(notice).getByRole('button', { name: 'Install Claude' })).toBeInTheDocument();
    expect(within(notice).getByRole('button', { name: 'Set path in Settings' })).toBeInTheDocument();
  });
});

describe('IDX-46: the kept prompt survives Settings and back', () => {
  it('Set path in Settings → back to Home: the prompt is still in the composer', async () => {
    const { createFakeHost } = await import('../test/fakeHost');
    const { AppShellForDraft } = await import('../test/draftHarness');
    const client = createFakeHost({ 'claude.check': () => missing, 'session.quickStart': () => Promise.reject(notFound()) });
    const { user, store } = renderWithIdx(<AppShellForDraft />, { client });
    await user.type(box(), 'remember me{Enter}');
    await waitFor(() => expect(box().value).toBe('remember me'));
    await user.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Set path in Settings' }));
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    act(() => { store.setState({ view: 'chat' }); });
    expect(box().value).toBe('remember me');
    expect(store.getState().composerDrafts).toEqual({});
  });
});

describe('verifier regressions', () => {
  it('defect 5: the composer unmounts while the send is in flight → the prompt is parked and back on return, notice included', async () => {
    const { createFakeHost } = await import('../test/fakeHost');
    const { AppShellForDraft } = await import('../test/draftHarness');
    let reject: (e: unknown) => void = () => {};
    const client = createFakeHost({ 'session.create': () => new Promise((_r, j) => { reject = j; }) });
    const { user, store } = renderWithIdx(<AppShellForDraft />, { client, state: inProject });
    await user.type(box(), 'slow lookup{Enter}');
    act(() => { store.setState({ view: 'settings' }); });
    await act(async () => { reject(notFound()); });
    expect(store.getState().composerDrafts).toEqual({ p1: 'slow lookup' });
    act(() => { store.setState({ view: 'chat' }); });
    expect(box().value).toBe('slow lookup');
    expect(screen.getByRole('alert')).toHaveTextContent(CLAUDE_CLI.notFoundMessage);
  });

  it('defect 3: ⌘T / New session with Claude Code missing says so (toast + the notice on that composer)', async () => {
    const { createActions } = await import('../store/actions');
    const { createFakeHost } = await import('../test/fakeHost');
    const { createIdxStore } = await import('../store/store');
    const toastSpy = await import('../ui/Toast');
    const spy = vi.spyOn(toastSpy, 'toast');
    const client = createFakeHost({ 'session.create': () => Promise.reject(notFound()) });
    const store = createIdxStore('w1', inProject);
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(store.getState().claudeNotice).toEqual({ key: 'p1' });
    expect(spy.mock.calls.some(([t]) => t.title === CLAUDE_CLI.notFoundMessage)).toBe(false); // in a send the composer shows it inline
    actions.dispose();
  });

  it('a stopped session shows its reason instead of hiding it in the database', async () => {
    renderWithIdx(<ChatView />, { state: {
      ...inProject, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: 'Start failed: boom' }) },
      messagesLoad: { s1: { status: 'ready', error: null } },
    } });
    // ticket 531: an empty stopped chat is the shared failure screen (reason, exits, the CLI's own words under Details).
    expect(await screen.findByTestId('start-failure')).toBeInTheDocument();
    expect(screen.getByTestId('start-failure-message')).toHaveTextContent('Start failed: boom');
  });

  it('a session stopped because Claude Code is missing shows the setup notice', async () => {
    renderWithIdx(<ChatView />, { state: {
      ...inProject, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: CLAUDE_CLI.notFoundMessage }) },
      messagesLoad: { s1: { status: 'ready', error: null } },
    } });
    expect(await screen.findByRole('alert')).toHaveTextContent(CLAUDE_CLI.notFoundMessage);
  });
});

describe('tickets 1435 + 1436: a project New chat shows the set-up notice and holds a send that could only fail', () => {
  const signedOut: ClaudeCheck = { found: true, path: '/Users/me/.local/bin/claude', source: 'common', version: '2.1.295', signedIn: false, tried: [] };
  it('signed out, Open a folder landing: the notice is there, the first Enter keeps the text and starts nothing; a second Enter sends anyway', async () => {
    const { user, client } = renderWithIdx(<ChatView />, { state: inProject, client: createFakeHost({ 'claude.check': () => signedOut, 'session.create': () => makeSession({ id: 's1', projectId: 'p1' }) }) });
    const notice = await screen.findByTestId('claude-setup-notice');
    expect(notice).toHaveTextContent(/not signed in/i);
    await waitFor(() => expect(document.querySelector('[data-preflights]')?.getAttribute('data-blocked')).toBe('claude'));
    await user.type(box(), 'hello{Enter}');
    expect(box().value).toBe('hello');
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'session.send')).toBe(false);
    expect(await screen.findByText(SEND_HOLD.copy.held)).toBeInTheDocument();
    await user.type(box(), '{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.create')).toBe(true));
  });
  it('missing CLI in a project: the install notice shows before any send', async () => {
    renderWithIdx(<ChatView />, { state: inProject, client: createFakeHost({ 'claude.check': () => missing }) });
    expect(await screen.findByTestId('claude-setup-notice')).toHaveTextContent(CLAUDE_CLI.notFoundMessage);
  });
  it('a second Claude account is never held by the default sign-in check', async () => {
    const second = makeProfile({ id: 'c2', label: 'Second Claude Sub', provider: 'claude', kind: 'claude-subscription' });
    const { user, client } = renderWithIdx(<ChatView />, { state: { ...inProject, profiles: [makeProfile(), second], draft: { ...inProject.draft, profileId: 'c2' } }, client: createFakeHost({ 'claude.check': () => signedOut, 'session.create': () => makeSession({ id: 's2', projectId: 'p1', profileId: 'c2' }) }) });
    await screen.findByTestId('claude-setup-notice');
    await user.type(box(), 'hi{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.create')).toBe(true));
  });
});
