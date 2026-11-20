import { SENDING, sendingCopyFor } from '#config';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const state = (messages: ReturnType<typeof makeMessage>[], status: 'working' | 'idle' = 'working') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: messages }, messagesLoad: { s1: ready },
});
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 });
const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('also run the tests')], ts: 2, queued: true });

describe('ticket 63: queued bubbles', () => {
  it('shows a muted "Queued" bubble with Edit and Cancel, below the running turn', () => {
    const later = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('still going')], ts: 3 });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued, later]) });
    const log = screen.getByRole('log', { name: 'Transcript' });
    const last = log.querySelector('[data-queued]') as HTMLElement;
    const running = screen.getByText('still going');
    expect(running.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(last).toHaveTextContent('also run the tests');
    expect(within(last).getByText(sendingCopyFor('claude').state.sent)).toBeInTheDocument();
    expect(within(last).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(within(last).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
  it('reads steps, then the live status line, then the queued message', () => {
    const later = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('still going')], ts: 3 });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued, later]) });
    const log = screen.getByRole('log', { name: 'Transcript' });
    const steps = screen.getByText('still going');
    const live = log.querySelector('[data-testid="live-status"]') as HTMLElement;
    const waiting = log.querySelector('[data-queued]') as HTMLElement;
    expect(live).toBeTruthy();
    expect(steps.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(live.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('Cancel withdraws it (session.cancelQueued) and the bubble goes', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued]) });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(client.calls).toContainEqual({ method: 'session.cancelQueued', params: { sessionId: 's1', messageId: 'q1' } });
    expect(screen.queryByText('also run the tests')).toBeNull();
  });
  it('Edit puts the text back into the composer draft for that chat', async () => {
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued]) });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'also run the tests' });
    expect(screen.queryByText('also run the tests')).toBeNull();
  });
  it("delivered (same id without queued) replaces it in place, once", () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued]) });
    act(() => store.setState((s) => ({ messages: { s1: [...s.messages.s1!.slice(0, 1), { ...queued, queued: undefined }] } })));
    expect(screen.getAllByText('also run the tests')).toHaveLength(1);
    expect(screen.queryByText(sendingCopyFor('claude').state.sent)).toBeNull();
  });
});

describe('ticket 63: "Updated from terminal" marker', () => {
  it('a synced system message is a centered divider (singular / plural), never a bubble', () => {
    const one = makeMessage({ id: 'sy1', sessionId: 's1', role: 'system', parts: [{ type: 'synced', source: 'terminal', count: 1 }], ts: 2 });
    const many = makeMessage({ id: 'sy2', sessionId: 's1', role: 'system', parts: [{ type: 'synced', source: 'terminal', count: 3 }], ts: 3 });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, one, many], 'idle') });
    expect(screen.getByRole('separator', { name: 'Updated from terminal · 1 new message' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Updated from terminal · 3 new messages' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-bubble]')).toHaveLength(1); // only the prompt
  });
  it('ticket 650: turns the CLI ran on its own get their own calm divider, never "Updated from terminal"', () => {
    const self = makeMessage({ id: 'sy3', sessionId: 's1', role: 'system', parts: [{ type: 'synced', source: 'self', count: 2 }], ts: 2 });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, self], 'idle') });
    expect(screen.getByRole('separator', { name: 'Continued on its own · 2 new messages' })).toBeInTheDocument();
    expect(screen.queryByText(/Updated from terminal/)).toBeNull();
    expect(document.querySelectorAll('[data-bubble]')).toHaveLength(1);
  });
  it('an empty thinking block leaves no row; a summary shows as a collapsed Thinking step', async () => {
    const reply = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'thinking', text: '' }, textPart('Hello.')], ts: 2 });
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, reply], 'idle') });
    expect(screen.queryByText(/Worked|Thought/)).toBeNull();
    unmount();
    const thought = { ...reply, parts: [{ type: 'thinking' as const, text: 'Checking the files first' }, textPart('Hello.')] };
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, thought], 'idle') });
    await user.click(screen.getAllByRole('button', { name: /^Thought/ })[0]!); // ticket 149: thinking only = "Thought"
    await user.click(screen.getByRole('button', { name: /^Thought.*Checking the files first/ }));
    expect(screen.getByText('Checking the files first')).toBeInTheDocument();
  });
});
