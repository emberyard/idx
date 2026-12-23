import { CHAT_TERMINAL } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createLazyRegistry, TerminalRegistryProvider } from '../terminal';
import { untypedClient } from '../host/client';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { DEFAULT_PREFS, rememberSurface, setProjectSurface, surfaceForProject, usePrefs } from '../theme/prefs';
import { chatTerminalTab } from './ChatTerminal';

vi.mock('../terminal/TerminalView', () => ({
  TerminalView: ({ terminalId, autoResume }: { terminalId: string; autoResume?: boolean }) => <div data-testid="terminal-view" data-id={terminalId} data-auto={String(autoResume)} />,
}));
vi.mock('../terminal', async (orig) => ({
  ...(await orig<typeof import('../terminal')>()),
  TerminalView: ({ terminalId, autoResume }: { terminalId: string; autoResume?: boolean }) => <div data-testid="terminal-view" data-id={terminalId} data-auto={String(autoResume)} />,
}));
const { ChatView } = await import('../app/ChatView');
const { TerminalPanel } = await import('../panel/TerminalPanel');

const claude = makeProfile();
const base = { profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } };
afterEach(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); });

describe('IDX-293: Same as last time (actions)', () => {
  const claudeSession = (p: { projectId: string; kind: string }, id = 'n1') => makeSession({ id, projectId: p.projectId, kind: p.kind as 'claude' });
  it('ticket 1893: with nothing picked in Settings, one terminal chat never sends the next New chat to the terminal', () => {
    rememberSurface('p1', 'terminal');
    expect(surfaceForProject('p1')).toBe('chat');
  });
  it('a project last used in Terminal opens its next new chat as a terminal; switching back makes the next one a chat', async () => {
    const client = createFakeHost({ 'session.create': (p) => claudeSession(p), 'session.returnToChat': () => makeSession({ id: 'n1', projectId: 'p1' }) });
    usePrefs.getState().update({ chatSurface: 'last', chatSurfaceChosen: true });
    const store = createIdxStore('w1', base);
    const actions = createActions(client, store);
    expect(surfaceForProject('p1')).toBe('chat'); // no history
    await actions.startClaudeTerminal(); // starting a chat in a terminal is "last" (ticket 423: opening one only drafts it)
    expect(usePrefs.getState().lastSurfaceByProject).toEqual({ p1: 'terminal' });
    store.setState({ activeSessionByProject: {} });
    const made = client.calls.filter((c) => c.method === 'session.create').length;
    await actions.newSession();
    expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(made); // ticket 423: a terminal draft, nothing created
    expect(store.getState().draft.surface).toBe('terminal');
    await actions.startClaudeTerminal();
    expect(client.calls.filter((c) => c.method === 'session.create').at(-1)?.params).toMatchObject({ deferStart: true });
    await actions.returnToChat('n1');
    expect(usePrefs.getState().lastSurfaceByProject).toEqual({ p1: 'chat' });
    const before = client.calls.filter((c) => c.method === 'session.create').length;
    store.setState({ activeSessionByProject: {} });
    await actions.newSession();
    expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(before); // a draft, no terminal
    actions.dispose();
  });
  it('the toggle on an open chat records the surface but never moves other chats; a fixed project rule ignores the memory', async () => {
    rememberSurface('p1', 'terminal');
    setProjectSurface('p1', 'chat');
    expect(surfaceForProject('p1')).toBe('chat');
    setProjectSurface('p1', 'last');
    expect(surfaceForProject('p1')).toBe('terminal');
  });
  it('a Gemini chat never follows the rule and never changes the memory', async () => {
    rememberSurface('p1', 'terminal');
    const gem = makeProfile({ id: 'gem', provider: 'gemini' });
    const client = createFakeHost({ 'session.create': (p) => claudeSession(p, 'g1') });
    const store = createIdxStore('w1', { ...base, profiles: [claude, gem], draft: { model: null, mode: 'ask' as const, profileId: 'gem' } });
    const actions = createActions(client, store);
    await actions.newSession();
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.find((c) => c.method === 'session.create')?.params).not.toHaveProperty('deferStart');
    expect(usePrefs.getState().lastSurfaceByProject).toEqual({ p1: 'terminal' });
    actions.dispose();
  });
});

describe('ticket 115: Claude chats as a terminal', () => {
  it('a project set to Terminal: ⌘T records the chat without starting an agent and shows its terminal in the chat column', async () => {
    setProjectSurface('p1', 'terminal');
    expect(surfaceForProject('p1')).toBe('terminal');
    expect(surfaceForProject('p2')).toBe('chat');
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, kind: p.kind }) });
    const store = createIdxStore('w1', base);
    const actions = createActions(client, store);
    await actions.newSession();
    expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(0); // ticket 423: ⌘T is a draft
    await actions.startClaudeTerminal();
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'p1', kind: 'claude', deferStart: true });
    const tab = chatTerminalTab(store.getState(), 'p1', 'n1');
    expect(tab).toMatchObject({ inChat: true, launch: { type: 'claude-handoff', sessionId: 'n1' } });
    actions.dispose();
  });

  it('⌥⌘T opens a terminal chat even in a Chat project; a typed prompt always starts a chat view', async () => {
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: `n${client.calls.length}`, projectId: p.projectId, kind: p.kind }) });
    const store = createIdxStore('w1', base);
    const actions = createActions(client, store);
    await actions.startClaudeTerminal();
    expect(client.calls.filter((c) => c.method === 'session.create').at(-1)?.params).toMatchObject({ deferStart: true });
    store.setState({ activeSessionByProject: {} });
    await actions.newSession({ as: 'chat' });
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.filter((c) => c.method === 'session.create').at(-1)?.params).not.toHaveProperty('deferStart');
    actions.dispose();
  });

  it('the chat column shows the chat\'s terminal (auto-resume on), the right panel does not list it', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1' });
    const reg = createLazyRegistry(untypedClient(createFakeHost({})));
    renderWithIdx(<TerminalRegistryProvider registry={reg}><ChatView /><TerminalPanel projectId="p1" /></TerminalRegistryProvider>, {
      state: { ...base, sessions: { s1: s }, activeSessionByProject: { p1: 's1' }, messagesLoad: { s1: { status: 'ready', error: null } },
        terminals: { p1: [{ id: 'tc', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false }, inChat: true, restored: true }, { id: 'tp' }] } },
    });
    await waitFor(() => expect(screen.getAllByTestId('terminal-view')).toHaveLength(2));
    const views = screen.getAllByTestId('terminal-view');
    expect(screen.getByTestId('chat-terminal')).toHaveAttribute('data-terminal-id', 'tc');
    expect(screen.getByTestId('chat-terminal').querySelector('[data-lazy-slot]')).toBeNull();
    expect(views.map((v) => v.getAttribute('data-id')).sort()).toEqual(['tc', 'tp']);
    expect(views.find((v) => v.getAttribute('data-id') === 'tc')).toHaveAttribute('data-auto', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toHaveLength(1);
    expect(screen.getByRole('radiogroup', { name: 'Show this chat as' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel })).toHaveAttribute('aria-checked', 'true');
  });

  it('IDX-429: a Gemini terminal chat stays a shell until Continue and says Interrupted: Continue', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', providerSessionId: 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0', restartInterrupt: { at: 4, was: 'working' } });
    const reg = createLazyRegistry(untypedClient(createFakeHost({})));
    renderWithIdx(<TerminalRegistryProvider registry={reg}><ChatView /></TerminalRegistryProvider>, {
      state: { ...base, sessions: { s1: s }, activeSessionByProject: { p1: 's1' }, messagesLoad: { s1: { status: 'ready', error: null } },
        terminals: { p1: [{ id: 'tc', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false }, inChat: true, restored: true }] } },
    });
    const view = await screen.findByTestId('terminal-view');
    expect(view).toHaveAttribute('data-auto', 'false');
    expect(screen.getByTestId('restarted-banner').textContent).toMatch(/Interrupted: Continue/);
  });

  it('a blank Claude chat offers its terminal; picking it opens the terminal at once (no handoff confirm)', async () => {
    const s = makeSession({ id: 's2', projectId: 'p1' });
    const { user, store } = renderWithIdx(<ChatView />, {
      state: { ...base, sessions: { s2: s }, activeSessionByProject: { p1: 's2' }, messagesLoad: { s2: { status: 'ready', error: null } } },
    });
    await user.click(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel }));
    await waitFor(() => expect(chatTerminalTab(store.getState(), 'p1', 's2')).toBeDefined());
    expect(await screen.findByTestId('chat-terminal')).toBeInTheDocument();
  });
});

describe('ticket 115: ⌥⌘T twice', () => {
  it('makes two terminal chats (a chat already in a terminal is never reused as "blank")', async () => {
    let n = 0;
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: `n${++n}`, projectId: p.projectId, kind: p.kind }) });
    const store = createIdxStore('w1', base);
    const actions = createActions(client, store);
    const a = await actions.startClaudeTerminal();
    store.setState((s) => ({ messagesLoad: { ...s.messagesLoad, n1: { status: 'ready', error: null } } }));
    const b = await actions.startClaudeTerminal();
    expect([a?.id, b?.id]).toEqual(['n1', 'n2']);
    expect(chatTerminalTab(store.getState(), 'p1', 'n2')).toBeDefined();
    actions.dispose();
  });
});
