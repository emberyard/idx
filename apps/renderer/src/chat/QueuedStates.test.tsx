import { COMPACT_ROW, MID_RUN, SENDING, sendingCopyFor } from '#config';
import { useToasts } from '../ui/Toast';
import { act, cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { applySessionEvents } from '../store/reduce';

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
const stateLine = () => document.querySelector('[data-queued-state]')?.textContent;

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
  it('IDX-1407 behind a question: names the question, and offers Skip the card and send now plus Use as the answer at once', async () => {
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [{ label: 'PDFs' }] }] } });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [card] } }) });
    expect(stateLine()).toBe(SENDING.state.waitingQuestion);
    const skip = screen.getByRole('button', { name: SENDING.blocked.skipCard });
    expect(skip).toBeVisible();
    await user.click(skip);
    expect(client.calls.filter((c) => c.method === 'session.promoteQueued')).toEqual([{ method: 'session.promoteQueued', params: { sessionId: 's1', messageId: 'q1' } }]);
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
  });
  it('IDX-1407 Use as the answer: the queued copy is taken back first, then it answers the one question (read once, never twice)', async () => {
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [{ label: 'PDFs' }] }] } });
    const { user, client, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [card] } }) });
    await user.click(screen.getByRole('button', { name: SENDING.blocked.useAsAnswer }));
    const order = client.calls.map((c) => c.method).filter((m) => m === 'session.cancelQueued' || m === 'session.answerPermission');
    expect(order).toEqual(['session.cancelQueued', 'session.answerPermission']);
    expect(client.calls.find((c) => c.method === 'session.answerPermission')).toMatchObject({ params: { sessionId: 's1', permissionId: 'qc', decision: 'allow', answers: { 'Which images?': 'also run the tests' } } });
    expect(store.getState().messages.s1!.some((m) => m.id === 'q1')).toBe(false);
  });
  it('IDX-1407 Use as the answer when the agent already has the message: says it is too late and answers nothing', async () => {
    useToasts.setState({ items: [] });
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [] }] } });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [card] } }) });
    client.handlers['session.cancelQueued'] = () => ({ cancelled: false });
    await user.click(screen.getByRole('button', { name: SENDING.blocked.useAsAnswer }));
    expect(client.calls.some((c) => c.method === 'session.answerPermission')).toBe(false);
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([SENDING.withdraw.tooLate('Claude')]);
  });
  it('IDX-1407 Use as the answer that fails (answered elsewhere): the text goes back to the message box, never lost', async () => {
    useToasts.setState({ items: [] });
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [] }] } });
    const { user, client, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [card] } }) });
    client.handlers['session.answerPermission'] = () => { throw new Error('already answered'); };
    await user.click(screen.getByRole('button', { name: SENDING.blocked.useAsAnswer }));
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: 'also run the tests' });
    expect(useToasts.getState().items.map((t) => t.title)).toContain(SENDING.blocked.answerFailed);
  });
  it('IDX-1407 a queued message with a picture is not offered Use as the answer (the picture would be dropped); Skip stays', () => {
    const card = makePermission({ id: 'qc', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which images?', options: [] }] } });
    const pic = queued({ queuedAs: 'next', heldBy: 'cli', parts: [textPart('this one'), { type: 'image', path: '/tmp/a.png' }] });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, pic], { permissions: { s1: [card] } }) });
    expect(screen.queryByRole('button', { name: SENDING.blocked.useAsAnswer })).toBeNull();
    expect(screen.getByRole('button', { name: SENDING.blocked.skipCard })).toBeVisible();
  });
  it('IDX-1407 Codex (no way to send a queued message now) gets no Skip button', () => {
    const s0 = state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } });
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...s0, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind: 'codex' }) } } });
    expect(screen.queryByRole('button', { name: SENDING.blocked.skipCard })).toBeNull();
  });
  it('IDX-1407 behind an approval: Skip the card and send now, and no Use as the answer', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    expect(screen.getByRole('button', { name: SENDING.blocked.skipCard })).toBeVisible();
    expect(screen.queryByRole('button', { name: SENDING.blocked.useAsAnswer })).toBeNull();
  });
  it('IDX-1407 a message the app holds (Gemini) is not offered Skip (that CLI cannot take it now); Edit and Cancel stay', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }, 'gemini') });
    expect(screen.queryByRole('button', { name: SENDING.blocked.skipCard })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
  it('held by the app (Gemini cannot take one mid-turn): says so, no fake "sent"', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    // ticket 839: with the running turn's age (from the prompt that began it).
    expect(stateLine()?.startsWith(`${sendingCopyFor('gemini').state.held} (running `)).toBe(true);
    expect(screen.queryByText(sendingCopyFor('claude').state.sent)).toBeNull();
  });
  it('ticket 839 every waiting line explains itself on hover in that CLI\'s words (why it waits, what ⌘↵ does)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    expect(document.querySelector('[data-queued-state]')).toHaveAttribute('aria-description', sendingCopyFor('gemini').whyQueued);
    expect(document.querySelector('[data-queued-state]')).not.toHaveAttribute('title');
    cleanup();
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli', queuePosition: 0 })], {}, 'grok') });
    expect(document.querySelector('[data-queued-state]')).toHaveAttribute('aria-description', sendingCopyFor('grok').whyQueued);
    expect(document.querySelector('[data-queued-state]')).not.toHaveAttribute('title');
  });
  it('ticket 839 Cancel always answers: "Cancelled · not sent", or why it is too late, never a click that does nothing', async () => {
    useToasts.setState({ items: [] });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'host' })], {}, 'gemini') });
    client.handlers['session.cancelQueued'] = () => ({ cancelled: false });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([SENDING.withdraw.tooLate('Gemini')]);
    client.handlers['session.cancelQueued'] = () => ({ cancelled: true });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useToasts.getState().items.map((t) => t.title)).toContain(SENDING.withdraw.cancelled);
  });
  it('IDX-505 Grok: its own queue holds it; the line says Queued in Grok with the place in line, never Gemini, and no Edit or Cancel is offered', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli', queuePosition: 2 })], {}, 'grok') });
    expect(stateLine()).toBe('Queued in Grok \u00b7 2 ahead');
    expect(document.body.textContent).not.toMatch(/Gemini|Claude/);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
  it('every state keeps Edit and Cancel (the X): a message waiting behind a card can be taken back', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ heldBy: 'cli' })], { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const row = document.querySelector('[data-queued]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
  it('once the CLI replays it (same id, no queued flag) the bubble becomes a normal prompt that says "Seen" once', () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued({ queuedAs: 'next', heldBy: 'cli' })]) });
    expect(document.querySelector('[data-seen]')).toBeNull();
    act(() => {
      const s = store.getState();
      store.setState(applySessionEvents(s, [{ sessionId: 's1', type: 'message', message: { ...queued(), queued: undefined, ts: 9 } }]));
    });
    expect(document.querySelector('[data-queued]')).toBeNull();
    expect(screen.getAllByText('also run the tests')).toHaveLength(1);
    // IDX-739: the line is now a "Delivered" chip; the old words are its hover text.
    const chips = document.querySelectorAll('[data-seen]');
    expect(chips).toHaveLength(1);
    expect(chips[0]!.textContent).toBe('Delivered');
    expect(chips[0]).toHaveAttribute('aria-description', sendingCopyFor('claude').state.seen);
    expect(chips[0]).not.toHaveAttribute('title');
  });
  it('ticket 839 the chip moves on to "Answered" once the agent has replied after the message', () => {
    const reply = makeMessage({ id: 'a9', sessionId: 's1', role: 'assistant', parts: [textPart('done, tests pass')], ts: 10 });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, { ...queued(), queued: undefined, delivered: true, ts: 9 }, reply]) });
    const chip = document.querySelector('[data-seen]')!;
    expect(chip.textContent).toBe(MID_RUN.answeredChip);
    expect(chip.getAttribute('data-delivered')).toBe('answered');
    expect(chip).toHaveAttribute('aria-description', MID_RUN.answeredTitle('Claude'));
    expect(chip).not.toHaveAttribute('title');
  });
  it('a stored message marked delivered shows the chip after a reload, with no live signal', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, { ...queued(), queued: undefined, delivered: true, ts: 9 }]) });
    expect(document.querySelectorAll('[data-delivered]')).toHaveLength(1);
  });
  it('a prompt that was never queued has no "Seen" line', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt]) });
    expect(document.querySelector('[data-seen]')).toBeNull();
  });
});
