import { REVIEW } from '@idx/protocol/config-review';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('../chat/Transcript');

const C = REVIEW.copy;
const base = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messagesLoad: { s1: { status: 'ready' as const, error: null } } };
const text = C.commentsMessage([
  { path: 'src/sort.py', line: 12, endLine: 12, quoted: ['return all(...)'], text: 'Use zip here; this reads twice.' },
  { path: 'README.md', line: 3, endLine: 3, quoted: ['## Usage'], text: 'Add one example.' },
]);

describe('sent review comments in the transcript', () => {
  it('shows one "Review comments (2)" bubble with a link row per comment, and the full text one fold away', async () => {
    const msg = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart(text), { type: 'review_comments', items: [
      { id: 'c1', path: 'src/sort.py', line: 12, endLine: 12, text: 'Use zip here; this reads twice.' },
      { id: 'c2', path: 'README.md', line: 3, endLine: 3, text: 'Add one example.' },
    ] }] });
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: [msg] } } });
    const bubble = screen.getByTestId('review-comments-bubble');
    expect(bubble).toHaveTextContent(C.reviewCommentsBubble(2));
    const links = screen.getAllByTestId('review-comment-link');
    expect(links[0]).toHaveTextContent('sort.py:12');
    expect(links[0]).toHaveTextContent('Use zip here; this reads twice.');
    // the long text stays out of the way until asked for
    expect(screen.queryByText(/Address each one/)).toBeNull();
    await user.click(links[1]!);
    expect(store.getState().diffTarget).toMatchObject({ sessionId: 's1', path: 'README.md', line: 3, scope: 'chat' });
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'files' }); // ticket 1930: Changes is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('changes');
    await user.click(screen.getByRole('button', { name: 'Show the full message' }));
    expect(screen.getByTestId('review-comments-bubble').textContent).toContain('Address each one');
  });
  it('a message with an agent note shows the owner\'s words as typed, and a muted "Told the agent" line that opens to the note', async () => {
    const note = C.agentNote.build(['src/a.ts: whole file put back to before turn 3.', 'src/b.ts: change 2 of 3 put back (lines 40-52).'], '').trim();
    const msg = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('now add tests'), { type: 'agent_note', text: note }] });
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: [msg] } } });
    expect(screen.getByText('now add tests')).toBeInTheDocument();
    const line = screen.getByRole('button', { name: C.toldTheAgent(2) });
    expect(screen.queryByText(/Re-read these files/)).toBeNull();
    await user.click(line);
    expect(screen.getByText(/Re-read these files/)).toBeInTheDocument();
  });
});
