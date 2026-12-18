import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { COPY_MESSAGE } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

// Ticket 1809: the person's own messages can be copied, sent or queued, from a hover icon and from the message menu.
const ready = { status: 'ready' as const, error: null };
const state = (messages: ReturnType<typeof makeMessage>[], status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov' }) }, messages: { s1: messages }, messagesLoad: { s1: ready },
});

describe('ticket 1809: copy your own message', () => {
  it('a sent message has a Copy icon that copies exactly what was typed, and says Copied', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('rename the file\nthen run the tests')] })]) });
    const row = document.querySelector('[data-user-row]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: COPY_MESSAGE.label }));
    expect(await navigator.clipboard.readText()).toBe('rename the file\nthen run the tests');
    expect(row.querySelector('.lucide-check')).not.toBeNull(); // the icon turns into a check
  });
  it('the message menu offers Copy message too', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hello there')] })]) });
    await user.click(screen.getByTestId('prompt-menu'));
    await user.click(screen.getByRole('menuitem', { name: COPY_MESSAGE.label }));
    expect(await navigator.clipboard.readText()).toBe('hello there');
  });
  it('a queued message has the Copy icon as well', async () => {
    const first = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('first')] });
    const q = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', ts: 2, parts: [textPart('also run the tests')], queued: true, queuedAs: 'next', heldBy: 'cli' });
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([first, q], 'working') });
    const row = document.querySelector('[data-queued]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: COPY_MESSAGE.label }));
    expect(await navigator.clipboard.readText()).toBe('also run the tests');
  });
});
