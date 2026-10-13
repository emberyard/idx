import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const { Transcript } = await import('../chat/Transcript');

/** ticket 77: one writer at a time between the chat and a terminal tab. */
const handedOff = makeSession({ id: 's1', projectId: 'p1', status: 'idle', handoff: { terminalId: 'term-1', since: 5 } });
const state = (session = handedOff) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: session },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('hi')] })] },
  terminals: { p1: [{ id: 'term-1', launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false } }] },
});

describe('ticket 77: chat handed off to a terminal', () => {
  it('locks the composer behind a calm banner; Return to chat asks the host, drops the tab and unlocks', async () => {
    const back = { ...handedOff, handoff: undefined };
    const client = createFakeHost({ 'session.returnToChat': () => back });
    const { user, store } = renderWithIdx(<Composer />, { client, state: state() });
    const banner = screen.getByTestId('handoff-banner');
    expect(banner).toHaveTextContent('Continuing in terminal');
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('placeholder', 'Continuing in terminal');
    await user.click(screen.getByRole('button', { name: 'Return to chat' }));
    expect(client.calls.some((c) => c.method === 'session.returnToChat')).toBe(true);
    expect(store.getState().terminals.p1).toEqual([]);
    expect(screen.queryByTestId('handoff-banner')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled();
  });

  it('a chat that is not handed off shows no banner', () => {
    renderWithIdx(<Composer />, { state: state(makeSession({ id: 's1', projectId: 'p1', status: 'idle' })) });
    expect(screen.queryByTestId('handoff-banner')).toBeNull();
  });
});

describe('ticket 77: read-back markers', () => {
  const base = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } };
  const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 });

  it('agy: says why the turns are not shown instead of counting them', () => {
    const m = makeMessage({ id: 'synced:a', sessionId: 's1', role: 'system', ts: 2, parts: [{ type: 'synced', source: 'terminal', count: 3, note: "Antigravity keeps its history encrypted, so IDX can't show these turns here. Open in terminal to read them." }] });
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: [prompt, m] } } });
    expect(screen.getByRole('separator', { name: 'Updated from terminal' })).toBeInTheDocument();
    expect(screen.getByText(/history encrypted/)).toBeInTheDocument();
  });

  it('a branch: both kept, and the chat branch can be continued in a new chat', async () => {
    const m = makeMessage({ id: 'synced:b', sessionId: 's1', role: 'system', ts: 2, parts: [{ type: 'synced', source: 'terminal', count: 1, fork: true, chatLeaf: 'a1' }] });
    const forked = makeSession({ id: 's2', projectId: 'p1', status: 'idle', title: 'G' });
    const client = createFakeHost({ 'session.keepChatBranch': () => forked });
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { client, state: { ...base, messages: { s1: [prompt, m] } } });
    expect(screen.getByText(/The terminal continued from an earlier point/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue the chat branch instead' }));
    expect(client.calls.find((c) => c.method === 'session.keepChatBranch')?.params).toEqual({ sessionId: 's1', messageId: 'synced:b' });
  });
});
