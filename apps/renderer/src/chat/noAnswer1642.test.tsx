import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NO_ANSWER } from '#config';
import type { Message } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NoAnswerCard } from './NoAnswerCard';
import { noAnswerOf } from './noAnswer';

// ticket 1642: a message that gets no output never looks fine. Real shape from the owner's chats: a user row followed only by usage and context rows.
const m = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's1', role, parts, ts } as Message);
const user = (text: string, ts = 1000) => m('u1', 'user', [{ type: 'text', text }], ts);
const usage = m('x1', 'system', [{ type: 'usage', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 } as never], 1100);

describe('ticket 1642 noAnswerOf', () => {
  it('a turn that ended with only usage rows is "ended" after the grace time', () => {
    expect(noAnswerOf([user('hello'), usage], 'idle', 1000 + NO_ANSWER.endedGraceMs + 1)?.kind).toBe('ended');
    expect(noAnswerOf([user('hello'), usage], 'idle', 1000 + 100)).toBeNull();
  });
  it('a working chat with no output is silent only after the limit', () => {
    expect(noAnswerOf([user('hello')], 'working', 1000 + NO_ANSWER.silentMs - 1)).toBeNull();
    expect(noAnswerOf([user('hello')], 'working', 1000 + NO_ANSWER.silentMs)?.kind).toBe('silent');
  });
  it('any reply, tool step, helper line, stop or slash command is not silence', () => {
    const late = 1e9;
    expect(noAnswerOf([user('hello'), m('a', 'assistant', [{ type: 'text', text: 'hi' }], 1100)], 'idle', late)).toBeNull();
    expect(noAnswerOf([user('hello'), m('t', 'tool', [], 1100)], 'working', late)).toBeNull();
    expect(noAnswerOf([user('/compact'), usage], 'idle', late)).toBeNull();
    expect(noAnswerOf([user('hello'), m('n', 'system', [{ type: 'notice', kind: 'stopped', title: 'Stopped' }], 1100)], 'idle', late)).toBeNull();
    expect(noAnswerOf([user('hello')], 'needs_you', late)).toBeNull();
  });
});

describe('ticket 1642 the card', () => {
  const state = (status: 'idle' | 'working', messages: Message[]) => ({
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
    messages: { s1: messages },
  });
  it('says so in plain words and Retry sends the same message again', async () => {
    const client = createFakeHost({ 'session.send': () => undefined });
    renderWithIdx(<NoAnswerCard sessionId="s1" />, { client, state: state('idle', [user('hello', Date.now() - 60_000), usage]) });
    expect(screen.getByTestId('no-answer')).toHaveTextContent(NO_ANSWER.copy.ended);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(NO_ANSWER.copy.retry) }));
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.send' && (c.params as { text: string }).text === 'hello')).toBe(true));
  });
  it('shows nothing when the chat answered', () => {
    renderWithIdx(<NoAnswerCard sessionId="s1" />, { client: createFakeHost({}), state: state('idle', [user('hello', Date.now() - 60_000), m('a', 'assistant', [{ type: 'text', text: 'hi' }], Date.now() - 50_000)]) });
    expect(screen.queryByTestId('no-answer')).toBeNull();
  });
});
