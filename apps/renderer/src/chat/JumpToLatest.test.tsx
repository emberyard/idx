import { RENDERER } from '#config';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { nextFrame } from '../test/frame';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';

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
    await nextFrame();
    expect(el.scrollTop).toBe(2400);

    scrollTo(el, 300);
    const pill = screen.getByRole('button', { name: 'Jump to latest' });
    geo.scroll = 2800;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a3', 'assistant', 'Even more')] } })));
    await nextFrame();
    expect(el.scrollTop).toBe(300);
    await user.click(pill);
    expect(el.scrollTop).toBe(2800);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });
  it('sending from the composer while scrolled up jumps to the bottom and follows again (the CLI does the same)', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    scrollTo(el, 200);
    // another chat's send is not ours
    act(() => { window.dispatchEvent(new CustomEvent(RENDERER.ownSendEvent, { detail: 'other' })); });
    expect(el.scrollTop).toBe(200);
    act(() => { window.dispatchEvent(new CustomEvent(RENDERER.ownSendEvent, { detail: 's1' })); });
    expect(el.scrollTop).toBe(2000);
    geo.scroll = 2400;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('u2', 'user', 'next')] } })));
    await nextFrame();
    expect(el.scrollTop).toBe(2400);
  });
  it('idle and scrolled up: no pill until something new arrives below', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500); // parked at the bottom, as after mount
    scrollTo(el, 200); // the reader scrolls up
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    geo.scroll = 2300;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('u2', 'user', 'next')] } })));
    await nextFrame();
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
  });
  it('a turn starting while parked at the bottom keeps following when the working row grows the content', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    await nextFrame(); // the mount's pin-to-bottom runs on the first frame
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    // The turn starts: the ~53px working row is added (no new message), then the browser fires a
    // scroll event with a gap above the threshold. That is content growth, not the reader.
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' } } })));
    await nextFrame();
    geo.scroll = 2053;
    fireEvent.scroll(el);
    expect(el.scrollTop).toBe(2053);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    // Later output still follows.
    geo.scroll = 2400;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a2', 'assistant', 'More')] } })));
    await nextFrame();
    expect(el.scrollTop).toBe(2400);
  });
  it('a row that arrives after the stream (the not-saved note) is pinned before the next frame; scrolled up, it stays put', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      // The stream's pins are one frame behind. The note is a later, quiet commit.
      now.mockReturnValue(1000);
      geo.scroll = 2040;
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('n1', 'assistant', 'Note: Claude Code is not saving this chat')] } })));
      expect(el.scrollTop).toBe(2040);
      scrollTo(el, 400);
      now.mockReturnValue(2000);
      geo.scroll = 2100;
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('n2', 'assistant', 'later')] } })));
      expect(el.scrollTop).toBe(400);
      // Back at the bottom. The live line is not a message: it leaves when the turn goes idle, and that gap has to pin before the next frame.
      scrollTo(el, 1600);
      act(() => store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' } } })));
      geo.scroll = 1624;
      act(() => store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })));
      expect(el.scrollTop).toBe(1624);
    } finally {
      now.mockRestore();
    }
  });
  it('re-pins on a content-height change seen by the ResizeObserver while following; not after the reader scrolled up', () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      geo.scroll = 2053;
      ro.resizeAll(800);
      expect(el.scrollTop).toBe(2053);
      scrollTo(el, 400);
      geo.scroll = 2200;
      ro.resizeAll(800);
      expect(el.scrollTop).toBe(400);
      // A streaming frame pins before layout. Growth that lands after that read (one transcript gap) is pinned by the post-layout probe, and only while still following.
      scrollTo(el, 1700);
      geo.scroll = 1724;
      ro.resizeAll(1, (node) => node instanceof HTMLElement && node.dataset.pinProbe !== undefined);
      expect(el.scrollTop).toBe(1724);
      scrollTo(el, 400);
      geo.scroll = 1800;
      ro.resizeAll(1, (node) => node instanceof HTMLElement && node.dataset.pinProbe !== undefined);
      expect(el.scrollTop).toBe(400);
      expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
    } finally {
      ro.restore();
    }
  });
});

describe('scroll position per chat (Polish A)', () => {
  it('a chat reopens where it was left, after switching away and back; one left at the bottom reopens at the bottom', async () => {
    const two = {
      ...state('idle'),
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) },
      messages: { s1: [msg('u1', 'user', 'go'), msg('a1', 'assistant', 'one')], s2: [makeMessage({ id: 'x', sessionId: 's2', role: 'user', parts: [textPart('two')] })] },
      messagesLoad: { s1: { status: 'ready' as const, error: null }, s2: { status: 'ready' as const, error: null } },
    };
    const { store } = renderWithIdx(<ChatView />, { state: two });
    const el = scroller();
    fakeGeometry(el, { scroll: 3000, client: 500 });
    scrollTo(el, 1200); // 1300 px above the bottom
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await nextFrame();
    scrollTo(el, 2500); // s2 at the bottom
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    await nextFrame();
    expect(el.scrollTop).toBe(1200);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await nextFrame();
    expect(el.scrollTop).toBe(3000);
  });
});

describe('no reading drift on column resize (Polish A)', () => {
  it('when the column width changes while scrolled up, the row being read stays where it was', async () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ChatView />, { state: state('idle') });
      const el = scroller();
      fakeGeometry(el, { scroll: 3000, client: 500 });
      let width = 800;
      Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width });
      el.getBoundingClientRect = () => ({ top: 100, bottom: 600, left: 0, right: width, width, height: 500, x: 0, y: 100, toJSON() {} }) as DOMRect;
      const row = document.querySelector('[role=log]')!.children[1]!;
      let rowTop = 150; // 50 px below the scroller's top edge
      row.getBoundingClientRect = () => ({ top: rowTop, bottom: rowTop + 80, left: 0, right: width, width, height: 80, x: 0, y: rowTop, toJSON() {} }) as DOMRect;
      scrollTo(el, 2500); // at the bottom
      scrollTo(el, 1200); // the reader scrolls up
      await nextFrame(); // anchor captured
      // Narrower column: text re-wraps, the row is now 230 px further down.
      width = 500;
      rowTop = 380;
      ro.resizeAll(500, (e) => e === el);
      expect(el.scrollTop).toBe(1430);
    } finally {
      ro.restore();
    }
  });
});
