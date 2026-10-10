import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');

const msg = (id: string, role: 'user' | 'assistant', text: string) => makeMessage({ id, sessionId: 's1', role, parts: [textPart(text)] });
const state = (status: 'idle' | 'working') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [msg('u1', 'user', 'go'), msg('a1', 'assistant', 'Working on it')] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});

/** jsdom has no layout: give the scroller a fixed geometry. */
function fakeGeometry(el: HTMLElement, height: { scroll: number; client: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height.scroll });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => height.client });
}
const scroller = () => document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
const scrollTo = (el: HTMLElement, top: number) => { el.scrollTop = top; fireEvent.scroll(el); };

describe('Jump to latest', () => {
  it('follows new output while at the bottom; scrolled up during a turn shows "Latest", which jumps back', async () => {
    const { store, user } = renderWithIdx(<ChatView />, { state: state('working') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();

    geo.scroll = 2400;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a2', 'assistant', 'More')] } })));
    expect(el.scrollTop).toBe(2400);

    scrollTo(el, 300);
    const pill = screen.getByRole('button', { name: 'Jump to latest' });
    geo.scroll = 2800;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a3', 'assistant', 'Even more')] } })));
    expect(el.scrollTop).toBe(300);
    await user.click(pill);
    expect(el.scrollTop).toBe(2800);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });
  it('idle and scrolled up: no pill until something new arrives below', () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 200);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    geo.scroll = 2300;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('u2', 'user', 'next')] } })));
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
  });
});
