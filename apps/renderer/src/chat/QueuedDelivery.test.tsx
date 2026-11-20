import { SENDING, sendingCopyFor } from '#config';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { isStatusQuestion } from './liveStatus';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

/**
 * ticket 689 (Rahul, 28 Oct 02:43): "status and eta??" sent with Enter while one 8-minute shell command ran sat as "Claude will see it at its
 * next step" with no hint that the step was the whole wait. The queued row now names the step and its time, offers Send now on the message
 * after a while (in a place it already holds, so nothing moves), and a pure status question gets the app's own answer at once.
 */
const T0 = Date.UTC(2026, 9, 28, 21, 0, 0);
const ready = { status: 'ready' as const, error: null };
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('make the video')], ts: T0 - 600_000 });
const longBash = makeMessage({
  id: 'a1', sessionId: 's1', role: 'assistant', ts: T0 - 492_000,
  parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'python -m venv .venv && pip install kokoro', description: 'Install local Kokoro TTS into a venv and retry the test line' } }],
});
const queued = (text: string, ts: number) => makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart(text)], ts, queued: true, queuedAs: 'next', heldBy: 'cli' });
const state = (messages: ReturnType<typeof makeMessage>[], kind: 'claude' | 'gemini' = 'claude') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind }) },
  messages: { s1: messages }, messagesLoad: { s1: ready },
});
const stateLine = () => document.querySelector('[data-queued-state]')?.textContent;
const nowButton = () => document.querySelector<HTMLButtonElement>('[data-queued-now]');

afterEach(() => { vi.useRealTimers(); });

describe('ticket 689: a message waiting behind a long step says what it waits for', () => {
  it('names the running step and how long it has run, not "at its next step"', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, longBash, queued('please also add captions', T0 - 5_000)]) });
    const work = screen.getByRole('button', { name: /steps?/ });
    if (work.getAttribute('aria-expanded') !== 'true') fireEvent.click(work);
    expect(document.querySelector('[data-steps]')?.className ?? '').not.toMatch(/absolute|overflow-y-auto/);
    const steps = document.querySelector('[data-steps]');
    const queuedRow = document.querySelector('[data-queued]');
    expect(steps).not.toBeNull();
    expect(queuedRow).not.toBeNull();
    expect(steps!.compareDocumentPosition(queuedRow!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stateLine()).toBe('Queued');
    expect(document.querySelector('[data-queued-state]')?.getAttribute('aria-description')).toContain('Install local Kokoro TTS'); // the kit tooltip shows it on hover (no browser title)
    expect(stateLine()).not.toContain('Install local Kokoro');
    expect(stateLine()).not.toBe(sendingCopyFor('claude').state.sent);
  });

  it('Send now holds its place, invisible, for the first 30 s, then shows and sends the message as Send now', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const { client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, longBash, queued('please also add captions', T0 - 5_000)]) });
    expect(nowButton()?.dataset.queuedNow).toBe('held');
    expect(nowButton()?.className).toMatch(/invisible/);
    expect(nowButton()?.disabled).toBe(true);
    vi.setSystemTime(T0 + SENDING.queuedNow.afterMs);
    // Any re-render picks up the new time (the row's clock ticks once a second in the app).
    act(() => { fireEvent.focus(window); });
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    expect(nowButton()?.dataset.queuedNow).toBe('shown');
    expect(nowButton()?.className).not.toMatch(/invisible/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: SENDING.queuedNow.label })); });
    expect(client.calls.find((c) => c.method === 'session.promoteQueued')?.params).toEqual({ sessionId: 's1', messageId: 'q1' });
    expect(client.calls.map((c) => c.method)).not.toContain('session.interrupt');
  });

  it('no running step (Claude is writing): the plain line, and no Send now button', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, queued('also this', T0)]) });
    expect(stateLine()).toBe(sendingCopyFor('claude').state.sent);
    expect(nowButton()).toBeNull();
  });

  it('Gemini (IDX holds it): no step line and no button; ticket 839: it says how long the turn it waits on has run', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0 + 10_000);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, longBash, makeMessage({ id: 'q1', sessionId: 's1', role: 'user', parts: [textPart('status?')], ts: T0, queued: true, heldBy: 'host' })], 'gemini') });
    expect(stateLine()).toBe(sendingCopyFor('gemini').state.heldFor('10m 10s'));
    expect(nowButton()).toBeNull();
    expect(document.querySelector('[data-status-answer]')).toBeNull();
  });
});

describe('ticket 689: a queued status question gets IDX\'s own answer at once', () => {
  it('shows the current step and its time, the turn so far, and that the message still goes to Claude', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, longBash, queued('status and eta?? where you time being spent?', T0 - 1_000)]) });
    const card = document.querySelector('[data-status-answer]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.querySelector(`[data-status-row="${SENDING.statusCard.step}"]`)?.textContent).toBe('Install local Kokoro TTS into a venv and retry the test line · 8m 12s');
    expect(card.querySelector(`[data-status-row="${SENDING.statusCard.turn}"]`)?.textContent).toMatch(/1 step$/);
    expect(card.textContent).toContain(SENDING.statusCard.note);
  });
  it('an ordinary instruction gets no card', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, longBash, queued('please also add captions', T0)]) });
    expect(document.querySelector('[data-status-answer]')).toBeNull();
  });
  it('recognises status questions, and only short ones', () => {
    for (const t of ['status and eta?? where you time being spent?', 'status?', 'ETA?', 'progress', 'how long will this take?', "what's you doing?".replace("what's you", "what are you"), 'still working?', 'update?'])
      expect(isStatusQuestion(t), t).toBe(true);
    for (const t of ['please also add captions', 'update the README', 'fix the status bar colour in Settings', 'update the README with the new status page and then run the full test suite before you commit anything'])
      expect(isStatusQuestion(t), t).toBe(false);
  });
});
