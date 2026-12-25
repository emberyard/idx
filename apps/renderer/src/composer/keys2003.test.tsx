import { SENDING } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TranscriptStopError } from '../chat/StopErrorCard';
import { plainStop } from '../lib/plainError';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { projectOfChatInFront } from '../store/selectors';
import { Composer } from './Composer';

const working = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: [] },
};
const sends = (c: { method: string; params: unknown }[]) => c.filter((x) => x.method === 'session.send');

describe('ticket 2003: keys say what they do', () => {
  it('⌘↵ sends nothing the first time and says what it will stop; Esc takes it back; the second press redirects', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: working });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'stop that{Meta>}{Enter}{/Meta}');
    expect(sends(client.calls)).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent(SENDING.redirectAgain('⌘↵'));
    await user.keyboard('{Escape}');
    expect(screen.queryByText(SENDING.redirectAgain('⌘↵'))).toBeNull();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(sends(client.calls)).toEqual([]);
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(sends(client.calls)).toHaveLength(1);
    expect(sends(client.calls)[0]).toMatchObject({ params: { delivery: 'redirect' } });
  });
  it('behind a waiting card ⌘↵ promises no stop: nothing is stopped there', async () => {
    const { user } = renderWithIdx(<Composer />, { state: { ...working, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'needs_you' }) } } });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'stop that{Meta>}{Enter}{/Meta}');
    expect(screen.queryByText(SENDING.redirectAgain('⌘↵'))).toBeNull();
  });
  it('the New chat button stays in the project of the chat on screen only', () => {
    const projects = { p1: { kind: 'folder' as const }, q: { kind: 'sandbox' as const, quick: true } };
    const at = (view: string, activeProjectId: string | null) => projectOfChatInFront({ view, activeProjectId, projects } as never);
    expect(at('chat', 'p1')).toBe('p1');
    expect(at('chat', 'q')).toBeNull();
    expect(at('chat', null)).toBeNull();
    expect(at('home', 'p1')).toBeNull();
  });
});

describe('ticket 2003: one failed send, one report', () => {
  const said = 'Claude failed to start: Claude Code process exited with code 1. stderr: the sample agent could not start.';
  const failed = (extra = {}) => ({
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: said }) },
    messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier')], ts: 1 })] },
    ...extra,
  });
  const bubble = { id: 'o1', text: 'tidy', attachments: [], mode: 'send', at: 100, state: 'failed', cli: 'Claude', starting: false, error: said };
  it('the stop card stays quiet while the bubble says the same; it is there without the bubble', () => {
    const one = renderWithIdx(<TranscriptStopError sessionId="s1" />, { state: failed({ outgoing: { s1: [bubble] } }) });
    expect(screen.queryByTestId('session-stopped')).toBeNull();
    one.unmount();
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { state: failed() });
    expect(screen.getByTestId('session-stopped')).toBeInTheDocument();
  });
  it('the reason is read in plain words', () => {
    expect(plainStop(said)).not.toMatch(/stderr|code 1/);
  });
});
