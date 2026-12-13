import { SEND_LATENCY } from '#config';
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { Outgoing } from '../store/outgoing';
import { Transcript } from './Transcript';

const out = (o: Partial<Outgoing> = {}): Outgoing => ({ id: 'o1', text: 'deploy it', attachments: [], mode: 'send', at: Date.now(), state: 'sending', cli: 'Claude', starting: true, ...o });
const state = (outgoing: Outgoing[], messages = [makeMessage({ id: 'u0', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('earlier')] })]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
  outgoing: { s1: outgoing },
});

describe('ticket 663: the bubble of a message on its way', () => {
  it('shows at the end of the chat at once, in the chat\'s bubble, and says "Starting Claude…" only after a moment', async () => {
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([out()]) });
    const row = container.querySelector('[data-outgoing=sending]');
    expect(row?.querySelector('[data-bubble]')?.textContent).toContain('deploy it');
    expect(screen.queryByText(SEND_LATENCY.copy.starting('Claude'))).toBeNull();
    await act(() => new Promise((r) => setTimeout(r, SEND_LATENCY.startingAfterMs + 50)));
    expect(screen.getByText(SEND_LATENCY.copy.starting('Claude'))).toBeInTheDocument();
  });

  it('a running chat says "Sending…" instead', async () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([out({ starting: false, at: Date.now() - 5000 })]) });
    expect(await screen.findByText(SEND_LATENCY.copy.sending)).toBeInTheDocument();
  });

  it('goes the moment the host row with its words is in the chat (never two bubbles)', () => {
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: state([out()], [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: Date.now(), parts: [textPart('deploy it')] })]),
    });
    expect(container.querySelector('[data-outgoing]')).toBeNull();
    expect([...container.querySelectorAll('[data-bubble]')].filter((b) => b.textContent?.includes('deploy it'))).toHaveLength(1);
  });

  it('a failed one says Not sent with the reason, and offers Retry and Edit', async () => {
    const { user, client, container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([out({ state: 'failed', error: 'Session is archived' })]) });
    expect(screen.getByText(`${SEND_LATENCY.copy.failed} · Session is archived`)).toBeInTheDocument();
    expect(container.querySelector('[data-outgoing=failed] [data-bubble]')).toHaveClass('border-error');
    expect(container.querySelector('[data-outgoing-error]')?.closest('[role="status"]')).toHaveClass('text-error-foreground');
    expect(container.querySelector('[data-outgoing-error]')).toHaveAttribute('aria-description', 'Session is archived');
    expect(screen.getByRole('button', { name: SEND_LATENCY.copy.retry })).toHaveClass('bg-overlay-hover');
    await user.click(screen.getByRole('button', { name: SEND_LATENCY.copy.retry }));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(true);
  });

  it('a chat whose only content is a message on its way is not "No messages yet"', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([out()], []) });
    expect(screen.queryByText('What should we work on?')).toBeNull();
    expect(screen.getByText('deploy it')).toBeInTheDocument();
  });

  it('ticket 1659: a failed bubble with a newer chat row folds above the last turn, counted, and Show opens it', async () => {
    const msgs = [
      makeMessage({ id: 'u0', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('earlier')] }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 5000, parts: [textPart('a day later answer')] }),
    ];
    const old = (id: string, text: string) => out({ id, text, state: 'failed', at: 2000, starting: false, error: 'no' });
    const { user, container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([old('o1', 'night one'), old('o2', 'night two')], msgs) });
    expect(container.querySelector('[data-outgoing]')).toBeNull();
    expect(screen.getByText(SEND_LATENCY.copy.staleFold(2))).toBeInTheDocument();
    // Above the last turn, not under the answer.
    const fold = screen.getByTestId('stale-not-sent');
    const answer = screen.getByText('a day later answer');
    expect(fold.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByTestId('stale-not-sent-toggle'));
    expect(container.querySelectorAll('[data-outgoing=failed]')).toHaveLength(2);
    expect(screen.getByText('night one')).toBeInTheDocument();
  });

  it('ticket 1659: Discard removes the bubble from the store and from local storage; nothing is sent', async () => {
    const { user, store, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([out({ state: 'failed', error: 'no', starting: false })]) });
    await user.click(screen.getByRole('button', { name: SEND_LATENCY.copy.discard }));
    expect(store.getState().outgoing['s1']).toBeUndefined();
    expect(localStorage.getItem(`idx.outgoing.failed.${store.getState().windowId}`)).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(document.querySelector('[data-outgoing]')).toBeNull();
  });

  it('ticket 1659: a fresh failed bubble stays at the bottom with Retry, Edit and Discard', () => {
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([out({ state: 'failed', error: 'no', at: Date.now() + 10_000 })]) });
    expect(screen.queryByTestId('stale-not-sent')).toBeNull();
    expect(container.querySelector('[data-outgoing=failed]')).not.toBeNull();
    for (const n of [SEND_LATENCY.copy.retry, SEND_LATENCY.copy.edit, SEND_LATENCY.copy.discard]) expect(screen.getByRole('button', { name: n })).toBeInTheDocument();
  });
  it('IDX-1668: with the oldest failed copy folded away, the failed bubble on screen still has Retry, and it sends that copy', async () => {
    const msgs = [
      makeMessage({ id: 'u0', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('earlier')] }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 5000, parts: [textPart('answer')] }),
    ];
    const old = out({ id: 'o1', text: 'folded one', state: 'failed', at: 2000, starting: false, error: 'no' });
    const fresh = out({ id: 'o2', text: 'on screen', state: 'failed', at: Date.now() + 10_000, starting: false, error: 'no' });
    const { user, client, container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([old, fresh], msgs) });
    expect(screen.getByTestId('stale-not-sent')).toBeInTheDocument();
    const bubble = container.querySelector('[data-outgoing-id="o2"]');
    const retry = bubble?.querySelector('[data-outgoing-retry]');
    expect(retry).not.toBeNull();
    await user.click(retry as HTMLElement);
    const sent = client.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { text: string }).text);
    expect(sent).toEqual(['on screen']);
  });
});
