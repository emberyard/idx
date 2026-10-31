import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';
import { buildTimeline } from './timeline';

/** IDX-739: a long finished reply shows its opening block and folds the rest. Display only. */
const long = `The answer is yes.\n\n## Evidence\n${Array.from({ length: 50 }, (_, i) => `fact number ${i + 1}`).join('\n\n')}`;
const messages = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 10 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart(long)], ts: 11 }),
];
const state = { state: {
  activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'acct' }) }, profiles: [makeProfile({ id: 'acct', provider: 'claude' })],
  messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, permissions: { s1: [] },
} };

describe('IDX-739 long reply fold', () => {
  it('shows the first block, a "Rest of reply" line, and opens the rest on click', async () => {
    renderWithIdx(<Transcript sessionId="s1" />, state);
    expect(screen.getByText('The answer is yes.')).toBeInTheDocument();
    const fold = document.querySelector('[data-long-reply]')!;
    expect(fold.getAttribute('data-long-reply')).toBe('folded');
    expect(screen.queryByText('fact number 50')).toBeNull();
    const button = fold.querySelector('button')!;
    expect(button.textContent).toMatch(/^Rest of reply · \d+ lines$/);
    fireEvent.click(button);
    expect(await screen.findByText('fact number 50')).toBeInTheDocument();
  });
  it('copy keeps the whole reply (the answer markdown is the text as written)', () => {
    const answer = buildTimeline(messages, false).find((i) => i.kind === 'text')!;
    expect(answer.kind === 'text' && answer.answer?.markdown).toBe(long);
  });
});
