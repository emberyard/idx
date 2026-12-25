import { COMPACT_ROW, QUEUED_WORD, SENDING, WORDS, sendingCopyFor } from '#config';
import { useToasts } from '../ui/Toast';
import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const state = (messages: ReturnType<typeof makeMessage>[], extra = {}, kind: 'claude' | 'gemini' | 'grok' = 'claude') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind }) },
  messages: { s1: messages }, messagesLoad: { s1: ready }, ...extra,
});
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 });
const queued = (o = {}) => makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('also run the tests')], ts: 2, queued: true, ...o });
// ticket 1940: the line says Queued; where the message is stands first in its hover.
// ticket 2031: the line says its own state; where it says only that it is queued, the finer state is the first line of its hover.
const stateLine = () => { const e = document.querySelector('[data-queued-state]'); const t = e?.textContent; return t === WORDS.work.queued || t === QUEUED_WORD ? e?.getAttribute('aria-description')?.split('\n')[0] ?? t : t; };

describe('ticket 199: a queued message says where it is', () => {
  it('sent into the running turn: Claude will see it at its next step', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })]) });
    expect(stateLine()).toBe(sendingCopyFor('claude').state.sent);
  });
  it('IDX-1564: while the conversation is compacting a queued message says it waits for that, not "Sending now"', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'now', heldBy: 'cli' })], { activity: { s1: { kind: 'compacting' } } }) });
    expect(stateLine()).toBe(COMPACT_ROW.queuedBehind);
  });
  it('Send now: sending now, Claude takes it next', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'now', heldBy: 'cli' })]) });
    expect(stateLine()).toBe(sendingCopyFor('claude').state.sentNow);
  });
  it('behind an approval or a question: waiting for the answer, then Claude sees it', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    expect(stateLine()).toBe(SENDING.state.waitingCard);
  });
  it('IDX-1407 behind a question: names the question, and offers Don\'t answer and send now', async () => {
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [{ label: 'PDFs' }] }] } });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [card] } }) });
    expect(stateLine()).toBe(SENDING.state.waitingQuestion);
    const skip = screen.getByRole('button', { name: SENDING.blocked.dontAnswer }); // ticket 1953: the same words as the card's own button
    expect(skip).toBeVisible();
    await user.click(skip);
    expect(client.calls.filter((c) => c.method === 'session.promoteQueued')).toEqual([{ method: 'session.promoteQueued', params: { sessionId: 's1', messageId: 'q1' } }]);
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
  });
  it('IDX-1407 Codex (no way to send a queued message now) gets no Skip button', () => {
    const s0 = state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } });
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...s0, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind: 'codex' }) } } });
    expect(screen.queryByRole('button', { name: SENDING.queuedNow.label })).toBeNull();
  });
  it('IDX-1407 behind an approval: the button says it skips the card', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    expect(screen.getByRole('button', { name: SENDING.blocked.skipCard })).toBeVisible();
      });
  it('IDX-1407 a message the app holds (Gemini) is not offered Skip (that CLI cannot take it now); × stays', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }, 'gemini') });
    expect(screen.queryByRole('button', { name: SENDING.queuedNow.label })).toBeNull();
    expect(screen.getByRole('button', { name: SENDING.withdraw.takeBack })).toBeInTheDocument();
  });
  it('held by the app (Gemini cannot take one mid-turn): says so, no fake "sent"', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    // ticket 839: with the running turn's age (from the prompt that began it).
    expect(stateLine()?.startsWith(`${sendingCopyFor('gemini').state.held} (running `)).toBe(true);
    expect(screen.queryByText(sendingCopyFor('claude').state.sent)).toBeNull();
  });
  it('ticket 839 every waiting line explains itself on hover in that CLI\'s words (why it waits, what ⌘↵ does)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    expect(document.querySelector('[data-queued-state]')).toHaveAccessibleDescription(expect.stringContaining(sendingCopyFor('gemini').whyQueued));
    expect(document.querySelector('[data-queued-state]')).not.toHaveAttribute('title');
    cleanup();
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli', queuePosition: 0 })], {}, 'grok') });
    expect(document.querySelector('[data-queued-state]')).toHaveAccessibleDescription(expect.stringContaining(sendingCopyFor('grok').whyQueued));
    expect(document.querySelector('[data-queued-state]')).not.toHaveAttribute('title');
  });
  it('ticket 839 × always answers when it is too late, never a click that does nothing', async () => {
    useToasts.setState({ items: [] });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    client.handlers['session.cancelQueued'] = () => ({ cancelled: false });
    await user.click(screen.getByRole('button', { name: SENDING.withdraw.takeBack }));
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([SENDING.withdraw.tooLate('Gemini')]);
  });
  it('IDX-505 Grok: its own queue holds it; the line says Queued in Grok with the place in line, never Gemini, and no × is offered', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli', queuePosition: 2 })], {}, 'grok') });
    expect(stateLine()).toBe('Queued in Grok \u00b7 2 ahead');
    expect(document.body.textContent).not.toMatch(/Gemini|Claude/);
    expect(screen.queryByRole('button', { name: SENDING.withdraw.takeBack })).toBeNull();
  });
  it('every state keeps the ×: a message waiting behind a card can be taken back', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const row = document.querySelector('[data-queued]') as HTMLElement;
    expect(within(row).getByRole('button', { name: SENDING.withdraw.takeBack })).toBeInTheDocument();
  });
  it('a delivered message shows nothing under it', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, { ...queued(), queued: undefined, delivered: true, ts: 9 }]) });
    expect(document.querySelector('[data-seen]')).toBeNull();
    expect(document.querySelector('[data-queued]')).toBeNull();
  });
});
