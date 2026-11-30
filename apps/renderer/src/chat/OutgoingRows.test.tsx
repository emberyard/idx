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
});
