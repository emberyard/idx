import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONG_REPLY } from '#config';
import { usePrefs } from '../theme/prefs';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';
import { buildTimeline } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

/** IDX-739: a long finished reply shows its opening block and folds the rest. Display only. */
const long = `The answer is yes.\n\n## Evidence\n${Array.from({ length: 50 }, (_, i) => `fact number ${i + 1}`).join('\n\n')}`;
const chat = (answer: string, n = 1) => [
  makeMessage({ id: `u${n}`, sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 10 }),
  makeMessage({ id: `a${n}`, sessionId: 's1', role: 'assistant', parts: [textPart(answer)], ts: 11 }),
];
const messages = chat(long);
const stateFor = (msgs: ReturnType<typeof chat>) => ({ state: {
  activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'acct' }) }, profiles: [makeProfile({ id: 'acct', provider: 'claude' })],
  messages: { s1: msgs }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, permissions: { s1: [] },
} });
const state = stateFor(messages);
afterEach(() => usePrefs.getState().update({ showLongAnswersInFull: true }));

describe('ticket 940 an answer shows in full by default', () => {
  it('a long answer with tables shows every line and no fold', async () => {
    renderWithIdx(<Transcript sessionId="s1" />, state);
    expect(await screen.findByText('fact number 50')).toBeInTheDocument();
    expect(document.querySelector('[data-long-reply]')).toBeNull();
  });
  it('a 45-line code block in an answer is not cut to a preview', async () => {
    const code = Array.from({ length: 45 }, (_, i) => `line ${i + 1}`).join('\n');
    renderWithIdx(<Transcript sessionId="s1" />, stateFor(chat(`Done.\n\n\`\`\`ts\n${code}\n\`\`\``, 2)));
    await waitFor(() => expect(document.querySelector('[data-testid=code-block]')?.textContent).toContain('line 45'), { timeout: 5000 });
    expect(document.querySelector('[data-code-fold]')).toBeNull();
  });
  it('a very large answer folds after a big opening, and the fold says what it holds', async () => {
    const huge = 'Audit done.\n\n' + Array.from({ length: 12 }, (_, s) => `## Part ${s + 1}\n\n${Array.from({ length: 48 }, (_, i) => `row ${s}-${i}`).join('\n')}`).join('\n\n');
    renderWithIdx(<Transcript sessionId="s1" />, stateFor(chat(huge, 3)));
    expect(await screen.findByText(/row 2-47/, undefined, { timeout: 5000 })).toBeInTheDocument();
    const fold = document.querySelector('[data-long-reply]')!;
    expect(fold.getAttribute('data-long-reply')).toBe('folded');
    expect(fold.querySelector('[data-long-reply-holds]')!.textContent).toBe('· Part 5, Part 6 and 6 more sections');
    expect(screen.queryByText(/row 11-47/)).toBeNull();
  });
});

describe('IDX-739 long reply fold (Show long answers in full off)', () => {
  it('shows the first block, a "Show all" line, and opens the rest on click', async () => {
    usePrefs.getState().update({ showLongAnswersInFull: false });
    expect(LONG_REPLY.setting.label).toBe('Show long answers in full');
    renderWithIdx(<Transcript sessionId="s1" />, state);
    expect(screen.getByText('The answer is yes.')).toBeInTheDocument();
    const fold = document.querySelector('[data-long-reply]')!;
    expect(fold.getAttribute('data-long-reply')).toBe('folded');
    expect(screen.queryByText('fact number 50')).toBeNull();
    const button = fold.querySelector('button')!;
    expect(button.textContent).toMatch(/^Show all · \d+ more lines· Evidence$/);
    fireEvent.click(button);
    expect(await screen.findByText('fact number 50')).toBeInTheDocument();
  });
  it('copy keeps the whole reply (the answer markdown is the text as written)', () => {
    const answer = buildTimeline(messages, false).find((i) => i.kind === 'text')!;
    expect(answer.kind === 'text' && answer.answer?.markdown).toBe(long);
  });
});
