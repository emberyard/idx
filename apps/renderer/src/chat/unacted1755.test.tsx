import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UNACTED_TURN } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildTimeline } from './timeline';
import { Transcript } from './Transcript';

// ticket 1755: a typed message the agent did not act on says so, with Resend.
const u = (text: string) => makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart(text)] });
const a = (text: string) => makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [textPart(text)] });
const tool = makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] });
const unacted = (msgs: ReturnType<typeof makeMessage>[]) => buildTimeline(msgs, false).filter((i) => i.id.startsWith(UNACTED_TURN.idPrefix));
const base = (messages: ReturnType<typeof makeMessage>[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: messages },
});

describe('ticket 1755: the agent did not act on your message', () => {
  it('the rule', () => {
    expect(UNACTED_TURN.isUnacted({ typed: true, replies: ['No response requested.'], acted: false })).toBe(true);
    expect(UNACTED_TURN.isUnacted({ typed: false, replies: ['No response requested.'], acted: false })).toBe(false);
    expect(UNACTED_TURN.isUnacted({ typed: true, replies: ['No response requested.'], acted: true })).toBe(false);
    expect(UNACTED_TURN.isUnacted({ typed: true, replies: ['Done: fixed the bug'], acted: false })).toBe(false);
    expect(UNACTED_TURN.isUnacted({ typed: true, replies: [], acted: false })).toBe(false);
  });
  it('a typed message answered by a stock non-answer gets the line', () => {
    expect(unacted([u('cotinnue'), a('No response requested.')])).toHaveLength(1);
  });
  it('a real answer, a tool step, a slash command and a turn nobody typed get none', () => {
    expect(unacted([u('cotinnue'), a('Carrying on with the build.')])).toHaveLength(0);
    expect(unacted([u('cotinnue'), tool, a('No response requested.')])).toHaveLength(0);
    expect(unacted([u('/compact'), a('No response requested.')])).toHaveLength(0);
    expect(unacted([a('No response requested.')])).toHaveLength(0);
  });
  it('Resend sends the same text again as its own turn', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base([u('cotinnue'), a('No response requested.')]) });
    expect(screen.getByTestId('unacted-turn')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: UNACTED_TURN.copy.resend }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'cotinnue', attachments: [] } });
  });
});
