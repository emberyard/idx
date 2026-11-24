import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_TERMINAL } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { chatTerminalTab } from './ChatTerminal';
import { chatTerminalToggle } from './chatTerminalToggle';
import { canHandOff, resumeCommand } from '../lib/resumeCommand';
import { tipOf } from '../test/tooltip';

vi.mock('../terminal/TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => <div data-testid="terminal-view" data-id={terminalId} />,
}));
vi.mock('../terminal', async (orig) => ({
  ...(await orig<typeof import('../terminal')>()),
  TerminalView: ({ terminalId }: { terminalId: string }) => <div data-testid="terminal-view" data-id={terminalId} />,
}));
const { ChatView } = await import('../app/ChatView');

const ID = '01a16831-a12e-75d2-b470-ee475a2804a6';
const none = { inViewWindow: false };
const subject = (kind: string, o: Record<string, unknown> = {}) => ({ kind: kind as 'claude', providerSessionId: ID, status: 'idle' as const, handedOff: false, ...o });
afterEach(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); });

describe('ticket 468: the Chat | Terminal switch per agent (state)', () => {
  it.each([['claude'], ['gemini'], ['grok'], ['cursor'], ['kimi'], ['opencode']])('%s with a first reply and a quiet chat: offered, naming its agent', (kind) => {
    expect(chatTerminalToggle(subject(kind), none)).toEqual({ state: 'offered', hint: CHAT_TERMINAL.copy.hint(CHAT_TERMINAL.name[kind]!) });
  });
  it('ticket 925: the hint says the same conversation continues in that agent\'s own terminal', () => {
    expect(chatTerminalToggle(subject('grok'), none)).toMatchObject({ hint: "Continue this same conversation in the Grok agent's own terminal" });
    expect(chatTerminalToggle(subject('cursor'), none)).toMatchObject({ hint: "Continue this same conversation in the Cursor agent's own terminal" });
    expect(CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name.gemini!)).toBe('Gemini agent');
  });
  it.each([['gemini'], ['grok'], ['cursor'], ['kimi'], ['opencode']])('%s before its first reply: shown, disabled, with the reason', (kind) => {
    expect(chatTerminalToggle(subject(kind, { providerSessionId: undefined }), none)).toMatchObject({ state: 'disabled', reason: 'After the first reply' });
  });
  it('Claude before its first reply: still offered (it starts in the terminal under an id IDX picks)', () => {
    expect(chatTerminalToggle(subject('claude', { providerSessionId: undefined }), none).state).toBe('offered');
  });
  it.each([['gemini'], ['grok'], ['cursor'], ['kimi'], ['opencode']])('%s mid-reply or waiting on an approval: disabled (stopping it would cut the reply)', (kind) => {
    expect(chatTerminalToggle(subject(kind, { status: 'working' }), none)).toMatchObject({ state: 'disabled', reason: 'Wait for the reply to finish' });
    expect(chatTerminalToggle(subject(kind, { status: 'needs_you' }), none)).toMatchObject({ state: 'disabled', reason: 'Answer the approval first' });
  });
  it.each([['gemini'], ['grok'], ['cursor'], ['kimi'], ['opencode']])('%s while the terminal holds it: always offered, so the way back is never blocked', (kind) => {
    expect(chatTerminalToggle(subject(kind, { status: 'working', handedOff: true }), none).state).toBe('offered');
  });
  it('hidden: Antigravity (only a terminal), Shell, and a popped-out chat window', () => {
    expect(chatTerminalToggle(subject('gemini', { providerSessionId: 'agy:abc' }), none).state).toBe('hidden');
    expect(chatTerminalToggle(subject('shell'), none).state).toBe('hidden');
    expect(chatTerminalToggle(subject('grok'), { inViewWindow: true }).state).toBe('hidden');
  });
  it('the resume command and the hand-off menu cover the same agents', () => {
    expect(resumeCommand({ kind: 'grok', providerSessionId: ID })).toBe(`grok --resume ${ID}`);
    expect(resumeCommand({ kind: 'cursor', providerSessionId: ID })).toBe(`cursor-agent --resume ${ID}`);
    expect(resumeCommand({ kind: 'opencode', providerSessionId: ID })).toBe(`opencode --session ${ID}`);
    expect(resumeCommand({ kind: 'kimi', providerSessionId: ID })).toBe(`kimi --session ${ID}`);
    expect(['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'shell'].map((k) => canHandOff({ kind: k as 'claude' }))).toEqual([true, true, true, true, true, true, false, false]);
  });
});

describe.each([['grok'], ['cursor'], ['gemini'], ['opencode'], ['kimi']] as const)('ticket 468: %s header switch (rendered)', (kind) => {
  const profile = makeProfile({ id: 'pr', provider: kind });
  const base = { profiles: [profile], draft: { model: null, mode: 'ask' as const, profileId: 'pr' }, activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } };
  const state = (s: ReturnType<typeof makeSession>) => ({ ...base, sessions: { s1: s }, activeSessionByProject: { p1: 's1' }, messages: { s1: [makeMessage({ id: 'm1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready' as const, error: null } } });

  it('Terminal asks first (the chat waits while the terminal has it), then opens the agent\'s terminal in the chat column; Chat comes back', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1', profileId: 'pr', kind, providerSessionId: kind === 'gemini' ? `gemini:${ID}` : ID });
    const client = createFakeHost({ 'session.returnToChat': () => ({ ...s, handoff: undefined }) });
    const { user, store } = renderWithIdx(<ChatView />, { client, state: state(s) });
    const terminal = await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name[kind]!) });
    expect(terminal).not.toHaveAttribute('aria-disabled');
    expect(terminal).toHaveAttribute('aria-description', CHAT_TERMINAL.copy.hint(CHAT_TERMINAL.name[kind]!));
    expect(tipOf(terminal)).toBe(CHAT_TERMINAL.copy.hint(CHAT_TERMINAL.name[kind]!));
    expect(terminal).not.toHaveAttribute('title');
    await user.click(terminal);
    await user.click(await screen.findByRole('button', { name: 'Open in terminal' })); // the one-writer heads-up
    await waitFor(() => expect(chatTerminalTab(store.getState(), 'p1', 's1')).toBeDefined());
    expect(chatTerminalTab(store.getState(), 'p1', 's1')?.launch).toMatchObject({ type: 'claude-handoff', sessionId: 's1' });
    expect(await screen.findByTestId('chat-terminal')).toBeInTheDocument();
    expect(usePrefs.getState().lastSurfaceByProject).toEqual({}); // Claude's "same as last time" memory is not touched by another CLI
    // The host stamps the lock with the tab that holds the chat (session event); Return to chat then closes that tab.
    const tabId = chatTerminalTab(store.getState(), 'p1', 's1')!.id;
    store.setState((st) => ({ sessions: { ...st.sessions, s1: { ...st.sessions.s1!, handoff: { since: 1, terminalId: tabId } } } }));
    await user.click(screen.getByRole('radio', { name: 'Chat' }));
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
    await waitFor(() => expect(chatTerminalTab(store.getState(), 'p1', 's1')).toBeUndefined());
  });

  it('before the first reply the Terminal segment is disabled and says why; clicking does nothing', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1', profileId: 'pr', kind });
    const { user, store } = renderWithIdx(<ChatView />, { state: state(s) });
    const terminal = await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name[kind]!) });
    expect(terminal).toHaveAttribute('aria-disabled', 'true');
    expect(terminal).toHaveAttribute('aria-description', 'After the first reply');
    expect(tipOf(terminal)).toBe('After the first reply');
    await user.click(terminal);
    expect(screen.queryByRole('button', { name: 'Open in terminal' })).toBeNull();
    expect(chatTerminalTab(store.getState(), 'p1', 's1')).toBeUndefined();
  });

  it('after a reply the switch stays (your reply to type is not Needs you)', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1', profileId: 'pr', kind, status: 'done', providerSessionId: kind === 'gemini' ? `gemini:${ID}` : ID, lastEventAt: 5 });
    renderWithIdx(<ChatView />, { state: state(s) });
    expect(await screen.findByRole('radio', { name: 'Chat' })).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name[kind]!) })).toBeInTheDocument();
  });

  it('mid-reply it is disabled with "Wait for the reply to finish"', async () => {
    const s = makeSession({ id: 's1', projectId: 'p1', profileId: 'pr', kind, status: 'working', providerSessionId: kind === 'gemini' ? `gemini:${ID}` : ID });
    renderWithIdx(<ChatView />, { state: state(s) });
    expect(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name[kind]!) })).toHaveAttribute('aria-description', 'Wait for the reply to finish');
    expect(tipOf(screen.getByRole('radio', { name: CHAT_TERMINAL.copy.cliLabel(CHAT_TERMINAL.name[kind]!) }))).toBe('Wait for the reply to finish');
  });
});
