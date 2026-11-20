import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('./ChatView');

const ready = { status: 'ready' as const, error: null };
const state = (kind: 'repo' | 'sandbox', withMessages = false) => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: withMessages ? Array.from({ length: 5 }, (_, i) => makeMessage({ id: `m${i}`, sessionId: 's1', role: i % 2 ? 'assistant' : 'user', parts: [textPart(i === 0 ? 'hello' : `line ${i}`)] })) : [] },
  messagesLoad: { s1: ready },
});
const placement = () => document.querySelector('[data-placement]')?.getAttribute('data-placement');

describe('new-chat placement (IDX-15)', () => {
  it('an existing chat with nothing in it centres the composer and says so (ticket 375): it is not a draft', () => {
    renderWithIdx(<ChatView />, { state: state('repo') });
    expect(placement()).toBe('center');
    const heading = screen.getByRole('heading', { name: 'What should we work on?' });
    expect(heading).toHaveClass('hero-title');
    expect(heading).not.toHaveClass('page-title');
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    expect(css).not.toContain('margin-bottom: 28vh');
    expect(css).toContain("[data-placement='center']:not([data-new-chat-page]) [data-testid='composer-slot'] { margin-top: calc(var(--idx-size-spacing) * 4); margin-bottom: 0; }");
    expect(screen.getByRole('banner', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Start a chat/ })).toBeNull();
    expect(screen.getByRole('form', { name: 'Composer' })).toBeInTheDocument();
    expect(screen.queryByRole('log', { name: 'Transcript' })).toBeNull();
    // Equal grow above and below the composer: centred, not docked.
    expect(screen.getByTestId('chat-below')).toHaveClass('grow');
  });

  it('a quick chat uses the quick-chat copy, not its generated folder name', () => {
    renderWithIdx(<ChatView />, { state: { ...state('sandbox'), activeSessionByProject: {} } });
    expect(screen.getByRole('heading', { name: 'What should we work on today?' })).toBeInTheDocument();
    expect(screen.queryByText(/site/)).toBeNull();
  });

  it('no session yet is the same centred state', () => {
    renderWithIdx(<ChatView />, { state: { ...state('repo'), activeSessionByProject: {} } });
    expect(placement()).toBe('center');
    expect(screen.getByRole('heading', { name: 'What should we work on in site?' })).toBeInTheDocument();
  });

  it('a running chat docks the composer on the floor', () => {
    const working = state('repo', true);
    working.sessions.s1 = makeSession({ id: 's1', projectId: 'p1', status: 'working' });
    renderWithIdx(<ChatView />, { state: working });
    expect(placement()).toBe('dock');
    expect(screen.getByTestId('composer-slot')).toHaveClass('mt-auto');
    expect(screen.getByTestId('chat-below')).toHaveClass('grow-0');
  });

  it('one turn docks the composer; the header stays above the thread', () => {
    renderWithIdx(<ChatView />, { state: { ...state('repo'), messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('hello')] })] } } });
    expect(placement()).toBe('dock');
    expect(screen.getByTestId('chat-below')).toHaveClass('grow-0');
    expect(screen.queryByRole('heading', { name: /Start a chat/ })).toBeNull();
  });

  it('one exchange docks the composer; a longer thread stays docked', () => {
    renderWithIdx(<ChatView />, { state: state('repo', true) });
    expect(placement()).toBe('dock');
    cleanup();
    const long = state('repo', true);
    long.messages.s1.push(makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('done')], ts: 2 }));
    long.messages.s1.push(makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('and more')], ts: 3 }));
    renderWithIdx(<ChatView />, { state: long });
    expect(placement()).toBe('dock');
    expect(screen.queryByRole('heading', { name: /Start a chat/ })).toBeNull();
    expect(screen.getByRole('log', { name: 'Transcript' })).toBeInTheDocument();
    expect(screen.getByTestId('chat-below')).toHaveClass('grow-0');
    // Polish A: no animated flex-grow (a layout shift every frame); the composer slides with a transform instead.
    expect(screen.getByTestId('chat-below')).not.toHaveClass('transition-dock');
  });

  it('the first message docks it: same composer element, draft and pickers kept', async () => {
    const { user, store } = renderWithIdx(<ChatView />, { state: state('repo') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'draft');
    const pickers = screen.getByRole('group', { name: 'Chat settings' });
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' } } })));
    expect(placement()).toBe('dock');
    expect(screen.getByRole('textbox', { name: 'Message' })).toBe(box);
    expect(box).toHaveValue('draft');
    expect(screen.getByRole('group', { name: 'Chat settings' })).toBe(pickers);
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeInTheDocument();
  });

  it('while the transcript is still loading it is not mistaken for an empty chat', async () => {
    renderWithIdx(<ChatView />, { state: { ...state('repo'), messages: {}, messagesLoad: { s1: { status: 'loading', error: null } } } });
    expect(placement()).toBe('dock');
    // the skeleton waits HISTORY.skeletonDelayMs so a fast first page never flashes it
    expect(await screen.findByRole('status', { name: 'Loading transcript' })).toBeInTheDocument();
  });
});

describe('⌘F find in the transcript (IDX-30)', () => {
  it('opens over a chat, finds text in the transcript, Esc closes and returns to the composer', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const long = state('repo', true);
    long.messages.s1.push(makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('done')], ts: 2 }));
    long.messages.s1.push(makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('again')], ts: 3 }));
    const { store } = renderWithIdx(<ChatView />, { state: long });
    expect(screen.queryByRole('searchbox', { name: 'Find in transcript' })).toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'f', metaKey: true }); });
    const box = screen.getByRole('searchbox', { name: 'Find in transcript' });
    act(() => { fireEvent.change(box, { target: { value: 'hello' } }); });
    expect(screen.getByRole('search', { name: 'Find in transcript' })).toHaveTextContent('1 of 1');
    const focus = store.getState().composerFocus;
    act(() => { fireEvent.keyDown(box, { key: 'Escape' }); });
    expect(screen.queryByRole('searchbox', { name: 'Find in transcript' })).toBeNull();
    expect(store.getState().composerFocus).toBe(focus + 1);
  });
  it('does nothing on an empty chat', () => {
    renderWithIdx(<ChatView />, { state: state('repo') });
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true })); });
    expect(screen.queryByRole('searchbox', { name: 'Find in transcript' })).toBeNull();
  });
});
