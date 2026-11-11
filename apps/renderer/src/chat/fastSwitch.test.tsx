import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useState } from 'react';
import { Transcript } from './Transcript';
import { flipChatsTwentyTimes } from './fastSwitch';

/** Mounts the transcript and flips between two chats. */
function FastSwitchHarness() {
  const [id, setId] = useState<'a' | 'b'>('a');
  return (
    <>
      <button type="button" onClick={() => setId((cur) => (cur === 'a' ? 'b' : 'a'))}>flip</button>
      <span data-open-chat={id} />
      <Transcript sessionId={id} />
    </>
  );
}

const HOUR = 3_600_000;
const now = Date.now();
const msg = (id: string, text: string) => makeMessage({ id: `m-${id}`, sessionId: id, role: 'user', parts: [textPart(text)], ts: 1 });

function base() {
  const idle = (id: string) => makeSession({ id, projectId: 'p1', title: id, lastEventAt: now - 2 * HOUR, lastActivityAt: now - 2 * HOUR });
  return {
    activeProjectId: 'p1',
    projects: { p1: makeProject({ id: 'p1' }) },
    sessions: { a: idle('a'), b: idle('b') },
    messages: { a: [msg('a', 'Ask only in A')], b: [msg('b', 'Ask only in B')] },
    messagesLoad: { a: { status: 'ready' as const, error: null }, b: { status: 'ready' as const, error: null } },
  };
}

describe('IDX-1183 fast chat switch', () => {
  it('a late recap from chat A never paints in chat B', async () => {
    const client = createFakeHost({
      'session.recap': (p: { id: string }) => new Promise((resolve) => {
        setTimeout(() => resolve({
          sessionId: p.id === 'a' ? 'b' : 'a',
          kind: 'claude', firstAsks: [`Started ${p.id}`], lastAsks: [`Open item ${p.id}`],
          lastReply: `Reply only in ${p.id}`, files: { count: 0, add: 0, del: 0, paths: [] },
          ticket: null, pr: null, contextTokens: 1, compacted: false, transcriptPath: '/t', messageCount: 1,
        }), 40);
      }),
    });
    const { user } = renderWithIdx(<FastSwitchHarness />, { client, state: base() });
    await flipChatsTwentyTimes(user, (open) => `Reply only in ${open === 'a' ? 'b' : 'a'}`, 20);
    await waitFor(() => expect(document.body.textContent ?? '').not.toMatch(/Reply only in/));
  });

  it('a go-ahead card stays on the chat that is waiting', async () => {
    const state = base();
    state.sessions.a = makeSession({ ...state.sessions.a, status: 'needs_you' });
    const { user } = renderWithIdx(<FastSwitchHarness />, { state });
    expect(await screen.findByRole('region', { name: /Reply to go ahead/i })).toHaveAttribute('data-reply-card', 'a');
    await flipChatsTwentyTimes(user, () => '', 20);
    const card = document.querySelector('[data-reply-card]');
    const open = document.querySelector('[data-open-chat]')?.getAttribute('data-open-chat');
    if (card) expect(card.getAttribute('data-reply-card')).toBe(open);
  });

  it('a stop card shows only the open chat’s error', async () => {
    const state = base();
    state.sessions.a = makeSession({ ...state.sessions.a, status: 'error', lastError: 'Boom only in A' });
    state.sessions.b = makeSession({ ...state.sessions.b, status: 'error', lastError: 'Boom only in B' });
    const { user } = renderWithIdx(<FastSwitchHarness />, { state });
    expect(await screen.findByText(/Boom only in A/)).toBeInTheDocument();
    await flipChatsTwentyTimes(user, (open) => `Boom only in ${open === 'a' ? 'b' : 'a'}`, 20);
  });

  it('a permission card never follows the other chat', async () => {
    const state = base();
    const perm = (id: string) => makePermission({ id: `perm-${id}`, sessionId: id, tool: 'Bash', input: { command: `secret-${id}` } });
    const { user } = renderWithIdx(<FastSwitchHarness />, {
      state: { ...state, permissions: { a: [perm('a')], b: [perm('b')] } },
    });
    expect(await screen.findByText(/secret-a/)).toBeInTheDocument();
    await flipChatsTwentyTimes(user, (open) => `secret-${open === 'a' ? 'b' : 'a'}`, 20);
  });
});
