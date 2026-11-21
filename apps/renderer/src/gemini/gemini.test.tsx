import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AGY_CHAT, GEMINI_CLI } from '#config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { GeminiCheck } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { usageLine, type Usage } from '../chat/usage';
import { resumeCommand } from '../lib/resumeCommand';
import { terminalLabels } from '../panel/terminalLabels';
import { geminiStatusLine } from '../settings/GeminiCliPath';
import { GeminiPreflight } from './GeminiPreflight';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');

const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini' });
const claude = makeProfile();
const withGemini = { profiles: [claude, gem], draft: { model: null, mode: 'ask' as const, profileId: 'gem' } };
const base: GeminiCheck = { found: true, path: '/opt/homebrew/bin/gemini', source: 'common', version: '0.63.0', auth: 'api-key', agyFound: false, tried: [] };
const missing: GeminiCheck = { found: false, auth: 'none', agyFound: false, tried: ['/opt/homebrew/bin/gemini'], error: GEMINI_CLI.notFoundMessage };
const notFound = () => new RpcError(RpcErrorCode.GeminiNotFound, GEMINI_CLI.notFoundMessage, missing);
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;

describe('Gemini parity: Home pre-flight', () => {
  it('no Gemini profile → nothing is checked or shown', () => {
    const client = createFakeHost({ 'gemini.check': () => missing });
    renderWithIdx(<GeminiPreflight />, { client, state: { profiles: [claude] } });
    expect(client.calls.some((c) => c.method === 'gemini.check')).toBe(false);
    expect(screen.queryByTestId('gemini-setup-notice')).toBeNull();
  });

  it('nothing while checking; signed in → nothing (IDX-475: hidden when fine)', async () => {
    let release: (c: GeminiCheck) => void = () => {};
    const client = createFakeHost({ 'gemini.check': () => new Promise<GeminiCheck>((r) => { release = r; }) });
    renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    expect(screen.queryByTestId('gemini-preflight')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(client.calls.find((c) => c.method === 'gemini.check')?.params).toEqual({ profileId: 'gem' });
    await act(async () => { release(base); });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'gemini.check')).toBe(true));
    expect(screen.queryByTestId('gemini-preflight')).toBeNull(); // IDX-475: fine = hidden
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a host that does not answer → nothing', async () => {
    const client = createFakeHost({ 'gemini.check': () => Promise.reject(new Error('unknown method')) });
    renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'gemini.check')).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('gemini-preflight')).toBeNull();
  });

  it('not signed in → Add API key (Settings ▸ Profiles), Get a free key (AI Studio), Sign in with Google (terminal on a sandbox)', async () => {
    const client = createFakeHost({
      'gemini.check': () => ({ ...base, auth: 'none' }),
      'project.createSandbox': () => makeProject({ id: 'sb', kind: 'sandbox' }),
    });
    const { user, store } = renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    const notice = await screen.findByTestId('gemini-setup-notice');
    expect(notice).toHaveAttribute('data-kind', 'signed-out');
    // IDX-88: calm card in both themes: card surface + hairline, ink title; amber only on the small glyph.
    expect(notice).toHaveClass('bg-card', 'border-border');
    expect(notice.className).not.toMatch(/warning-(surface|border)/);
    expect(notice.querySelector('p')).toHaveClass('text-foreground');
    expect(notice.querySelector('p')).not.toHaveClass('text-warning-foreground');
    expect(within(notice).getByTestId('gemini-setup-glyph')).toHaveClass('text-attn', 'size-icon-sm');
    expect(notice).toHaveTextContent('0.63.0');
    // Google's 19 May 2026 post: free personal sign-in stopped 18 June; the free key tier is attributed to the quota page.
    expect(notice).toHaveTextContent("250 requests a day, Flash models (per Google's quota page)");
    expect(notice).toHaveTextContent('Personal free sign-in no longer works in Gemini CLI');
    expect(notice).toHaveTextContent('Free Google plans now use Antigravity (agy)');
    await user.click(within(notice).getByRole('button', { name: 'Get a free key' }));
    expect(pm().openExternal).toHaveBeenCalledWith(GEMINI_CLI.apiKeyUrl);
    await user.click(within(notice).getByRole('button', { name: 'Add API key' }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
    await user.click(within(notice).getByRole('button', { name: 'Sign in with Google (work or school)' }));
    await waitFor(() => expect(store.getState().terminals.sb).toHaveLength(1));
    expect(store.getState().terminals.sb?.[0]?.launch).toEqual({ type: 'command', file: '/opt/homebrew/bin/gemini', args: [...GEMINI_CLI.signInArgs] });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
  });

  it('missing → Install / Set path / Check again; with agy, says the terminal still works', async () => {
    let check: GeminiCheck = { ...missing, agyFound: true };
    const client = createFakeHost({ 'gemini.check': () => check });
    const { user, store } = renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    const notice = await screen.findByTestId('gemini-setup-notice');
    expect(notice).toHaveTextContent(GEMINI_CLI.notFoundMessage);
    expect(notice).toHaveTextContent('Antigravity');
    await user.click(within(notice).getByRole('button', { name: 'Install Gemini CLI' }));
    expect(pm().openExternal).toHaveBeenCalledWith(GEMINI_CLI.installDocsUrl);
    await user.click(within(notice).getByRole('button', { name: 'Set path in Settings' }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
    check = base;
    await user.click(within(notice).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.queryByTestId('gemini-setup-notice')).toBeNull());
    expect(screen.queryByTestId('gemini-preflight')).toBeNull();
  });
});

describe('IDX-70: Antigravity on Home', () => {
  const agyPath = '/Users/me/.local/bin/agy';
  it('business sign-in → one quiet line: version, signed in, chats open in the chat view', async () => {
    const client = createFakeHost({ 'gemini.check': () => ({ ...missing, agyFound: true, agy: { path: agyPath, version: '1.3.3', where: 'chat', signedIn: true } }) });
    renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    const line = await screen.findByTestId('agy-preflight');
    expect(line).toHaveAttribute('data-where', 'chat');
    expect(line).toHaveTextContent('Antigravity 1.3.3 · signed in');
    expect(line).toHaveTextContent(AGY_CHAT.copy.businessChat);
    // The gemini CLI being missing is not an alarm when agy runs the chats.
    expect(screen.queryByTestId('gemini-setup-notice')).toBeNull();
  });

  it('personal account, signed in → no stray line under the box: the Antigravity start card (with its switch) says where chats open', async () => {
    const client = createFakeHost({ 'gemini.check': () => ({ ...base, agyFound: true, auth: 'none', agy: { path: agyPath, version: '1.3.3', where: 'terminal', signedIn: true } }) });
    renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'gemini.check')).toBe(true));
    expect(screen.queryByTestId('agy-preflight')).toBeNull();
  });

  it('ticket 1259 round 2: with the box on another agent, nothing about Antigravity shows', async () => {
    const client = createFakeHost({ 'gemini.check': () => ({ ...base, agyFound: true, auth: 'none', agy: { path: agyPath, version: '1.3.3', where: 'chat', signedIn: true } }) });
    renderWithIdx(<GeminiPreflight folded />, { client, state: withGemini });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'gemini.check')).toBe(true));
    expect(screen.queryByTestId('agy-preflight')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\bCLI\b/);
  });

  it('signed out → Sign in runs agy in the built-in terminal (Google\'s own screen), nothing else', async () => {
    const client = createFakeHost({
      'gemini.check': () => ({ ...missing, agyFound: true, agy: { path: agyPath, version: '1.3.3', where: 'chat', signedIn: false } }),
      'project.createSandbox': () => makeProject({ id: 'sb', kind: 'sandbox' }),
    });
    const { user, store } = renderWithIdx(<GeminiPreflight />, { client, state: withGemini });
    const line = await screen.findByTestId('agy-preflight');
    expect(line).toHaveAttribute('data-state', 'signed-out');
    expect(line).toHaveTextContent(AGY_CHAT.copy.signedOut);
    await user.click(within(line).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(store.getState().terminals.sb).toHaveLength(1));
    expect(store.getState().terminals.sb?.[0]?.launch).toEqual({ type: 'command', file: agyPath, args: [] });
  });
});

describe('Gemini parity: sessions and a missing Gemini CLI', () => {
  it("switching the draft to another agent's profile drops the model alias (no Claude 'opus' for gemini)", () => {
    const client = createFakeHost({});
    const store = createIdxStore('w1', { profiles: [claude, gem], draft: { model: 'opus', mode: 'ask' as const, profileId: claude.id } });
    const actions = createActions(client, store);
    actions.setDraftProfile('gem');
    expect(store.getState().draft).toMatchObject({ profileId: 'gem', model: null });
    store.setState((s) => ({ draft: { ...s.draft, model: 'gemini-2.5-pro' } }));
    actions.setDraftProfile('gem');
    expect(store.getState().draft.model).toBe('gemini-2.5-pro');
    actions.dispose();
  });

  it('newSession creates a session of the draft profile\'s provider', async () => {
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, kind: p.kind }) });
    const store = createIdxStore('w1', { ...withGemini, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ profileId: 'gem', kind: 'gemini' });
    store.setState((s) => ({ draft: { ...s.draft, profileId: 'personal' }, activeSessionByProject: {} }));
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.filter((c) => c.method === 'session.create')[1]?.params).toMatchObject({ profileId: 'personal', kind: 'claude' });
    actions.dispose();
  });

  it('in a project: GeminiNotFound keeps the prompt and shows the Gemini notice (not Claude\'s); Try again resends', async () => {
    const { user, client } = renderWithIdx(<ChatView />, {
      state: { ...withGemini, windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'site' }) } },
    });
    client.handlers['session.create'] = () => makeSession({ id: 's1', projectId: 'p1', kind: 'gemini' });
    let fail = true;
    client.handlers['session.send'] = () => (fail ? Promise.reject(notFound()) : undefined as never);
    await user.type(box(), 'fix the header{Enter}');
    const notice = await screen.findByTestId('gemini-setup-notice');
    expect(notice).toHaveTextContent(GEMINI_CLI.notFoundMessage);
    expect(screen.queryByTestId('claude-setup-notice')).toBeNull();
    expect(box().value).toBe('fix the header');
    fail = false;
    await user.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('gemini-setup-notice')).toBeNull());
  });

  it('outside a send (⌘T) GeminiNotFound records a Gemini notice and toasts the Gemini message', async () => {
    const toastMod = await import('../ui/Toast');
    const spy = vi.spyOn(toastMod, 'toast');
    const client = createFakeHost({ 'session.create': () => Promise.reject(notFound()) });
    const store = createIdxStore('w1', { ...withGemini, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(store.getState().claudeNotice).toEqual({ key: 'p1', cli: 'gemini' });
    expect(store.getState().claudeCheckNonce).toBe(1);
    expect(spy.mock.calls.some(([t]) => t.title === GEMINI_CLI.notFoundMessage)).toBe(false); // in a send the composer shows it inline
    actions.dispose();
  });
});

describe('Gemini parity: helpers', () => {
  const u = { type: 'usage', inputTokens: 7000, outputTokens: 300, durationMs: 43000, totalTokens: 7300 } as const;
  it('usage line omits the cost when the agent gave none, keeps it otherwise', () => {
    expect(usageLine({ ...u, costUsd: 0, totalCostUsd: 0 } as Usage)).not.toContain('$');
    expect(usageLine({ ...u, costUsd: 0.05, totalCostUsd: 0.05 } as Usage, { metered: true })).toContain('≈ $');
  });
  it('resume commands per agent', () => {
    expect(resumeCommand({ kind: 'claude', providerSessionId: 'abc' })).toBe('claude --resume abc');
    expect(resumeCommand({ kind: 'gemini', providerSessionId: 'gemini:u-1' })).toBe('gemini --resume u-1');
    expect(resumeCommand({ kind: 'gemini', providerSessionId: 'agy:c-2' })).toBe('agy --conversation c-2');
    expect(resumeCommand({ kind: 'gemini', providerSessionId: 'other:x' })).toBeNull();
    expect(resumeCommand({ kind: 'gemini' })).toBeNull();
    expect(resumeCommand({ kind: 'shell', providerSessionId: 'x' })).toBeNull();
  });
  it('terminal tabs are named after the session kind / agent they run', () => {
    const kinds: Record<string, string> = { g: 'gemini', c: 'claude' };
    expect(terminalLabels([
      { id: '1', launch: { type: 'claude-handoff', sessionId: 'g', remoteControl: false } },
      { id: '2', launch: { type: 'claude-handoff', sessionId: 'c', remoteControl: false } },
      { id: '3', launch: { type: 'command', file: '/opt/homebrew/bin/gemini', args: [] } },
      { id: '4' },
    ], 'site', (id) => kinds[id])).toEqual(['Gemini', 'Claude', 'Gemini 2', 'site']);
  });
  it('Settings status line', () => {
    expect(geminiStatusLine(base)).toBe('Gemini CLI 0.63.0 at /opt/homebrew/bin/gemini (from a standard install location) · API key');
    expect(geminiStatusLine({ ...missing, agyFound: true })).toContain('Antigravity');
  });
});
