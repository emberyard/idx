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
    const ro = installResizeObserver();
    try {
    const { store, user } = renderWithIdx(<ChatView />, { state: state('working') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();

    geo.scroll = 2400;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a2', 'assistant', 'More')] } })));
    ro.resizeAll(800);
    expect(el.scrollTop).toBe(2400);

    scrollTo(el, 300);
    const pill = screen.getByRole('button', { name: 'Jump to latest' });
    geo.scroll = 2800;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('a3', 'assistant', 'Even more')] } })));
    ro.resizeAll(800);
    expect(el.scrollTop).toBe(300);
    await user.click(pill);
    expect(el.scrollTop).toBe(2800);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    } finally { ro.restore(); }
  });
  it('the control counts the replies and messages that arrived since the reader scrolled away (steps alone do not count)', async () => {
    const ro = installResizeObserver();
    try {
      const { store, user } = renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      scrollTo(el, 300);
      expect(screen.getByRole('button', { name: 'Jump to latest' }).querySelector('[data-jump-count]')).toBeNull();
      geo.scroll = 2800;
      const step = makeMessage({ id: 'a2s', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] as never });
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), step, msg('a3', 'assistant', 'One'), msg('a4', 'assistant', 'Two')] } })));
      ro.resizeAll(800);
      expect(screen.getByRole('button', { name: 'Jump to latest' }).querySelector('[data-jump-count]')).toHaveTextContent('2 new');
      await user.click(screen.getByRole('button', { name: 'Jump to latest' }));
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    } finally { ro.restore(); }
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
  it('idle and scrolled up: the pill shows at once, and stays when something new arrives below (ticket 2023)', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500); // parked at the bottom, as after mount
    scrollTo(el, 200); // the reader scrolls up
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
    geo.scroll = 2300;
    act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('u2', 'user', 'next')] } })));
    await nextFrame();
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
  });
  it('a turn starting while parked at the bottom keeps following when the working row grows the content', async () => {
    const ro = installResizeObserver();
    try {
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
    ro.resizeAll(800);
    expect(el.scrollTop).toBe(2400);
    } finally { ro.restore(); }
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
      // Growth that lands after the commit (one transcript gap) is pinned by the post-layout probe, once, and only while still following.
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

  it('a real upward scroll is left alone: wheel, inertia, Page Up, Home, scrollbar, and find', () => {
    const ro = installResizeObserver();
    try {
      const { store } = renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      const leave = (top: number) => {
        scrollTo(el, top);
        geo.scroll += 80;
        act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg(`m${top}`, 'assistant', 'more')] } })));
        ro.resizeAll(800);
        expect(el.scrollTop).toBe(top);
        // back on the bottom, following again
        scrollTo(el, geo.scroll - geo.client);
        expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
      };
      leave(1498); // wheel / one tick, height unchanged
      leave(1490); // trackpad inertia, a few pixels
      leave(1500 - 500); // Page Up, one page
      leave(0); // Home
      leave(40); // scrollbar drag
      leave(640); // find-in-chat scrolls the match into view
    } finally { ro.restore(); }
  });

  it('IDX-1709: reaching the bottom during a turn does not flicker Latest and the status line (the band leaving is not the reader scrolling up)', () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const band = () => document.querySelector('[data-jump-band]') !== null;
      // Like a browser: the "Latest" band takes 40px from the scroller while it shows, and a taller scroller clamps scrollTop to the new end.
      const geo = { scroll: 2000 };
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => geo.scroll });
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => (band() ? 460 : 500) });
      const settle = () => { for (let i = 0; i < 4; i++) { const max = geo.scroll - el.clientHeight; if (el.scrollTop > max) scrollTo(el, max); } };
      scrollTo(el, 1500);
      settle();
      // The reader scrolls up: Latest shows.
      scrollTo(el, 1000);
      settle();
      expect(band()).toBe(true);
      // Then a trackpad flick back down: momentum keeps sending scroll events at the end of the list.
      let toggles = 0;
      let was = band();
      for (let i = 0; i < 10; i++) {
        scrollTo(el, geo.scroll - el.clientHeight);
        if (band() !== was) { toggles += 1; was = band(); }
        settle();
        if (band() !== was) { toggles += 1; was = band(); }
      }
      // One change: Latest leaves once and stays gone, and the view rests on the very end (where the live status line is).
      expect(toggles).toBe(1);
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
      expect(el.scrollTop).toBe(geo.scroll - el.clientHeight);
    } finally { ro.restore(); }
  });

  it('rows that leave and come back in one frame move the page, with no hand on it: it keeps following (ticket 2023)', () => {
    renderWithIdx(<ChatView />, { state: state('working') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    // The rows went from 2000 to 1900 (the browser clamps to 1400) and back up to 1932 before the scroll event.
    geo.scroll = 1932;
    scrollTo(el, 1400);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    expect(el.scrollTop).toBeGreaterThanOrEqual(1432);
  });

  it('a small real upward scroll while the height changes is not treated as layout, and is not yanked back', () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      // Height drops 30px (a row above left) and the reader also moved 8px. Those are not the same delta.
      geo.scroll = 1970;
      fireEvent.wheel(el); // the reader's hand
      scrollTo(el, 1462);
      expect(el.scrollTop).toBe(1462);
      geo.scroll = 2100;
      ro.resizeAll(800);
      expect(el.scrollTop).toBe(1462);
      expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
    } finally { ro.restore(); }
  });

  it('the matching drop (rows above leaving, no reader) keeps following and does not jump', () => {
    const ro = installResizeObserver();
    try {
      renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2100, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1600);
      geo.scroll = 2060;
      scrollTo(el, 1560);
      expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
      geo.scroll = 2200;
      ro.resizeAll(800);
      expect(el.scrollTop).toBe(2200);
    } finally { ro.restore(); }
  });

  it('the post-layout pin stops when the turn ends, the chat switches, the view unmounts, or the window is hidden', () => {
    const ro = installResizeObserver();
    const vis = document.visibilityState;
    let hidden = false;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    try {
      const { store, unmount } = renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      const probe = () => document.querySelector<HTMLElement>('[data-pin-probe]');
      const arm = () => probe()?.dataset.arm;
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('g', 'assistant', 'g')] } })));
      const whileWorking = arm();
      expect(whileWorking).toBeDefined();
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('h', 'assistant', 'h')] } })));
      expect(arm()).toBe(whileWorking);
      expect(document.visibilityState).toBe('hidden');
      el.scrollTop = 400;
      ro.resizeAll(1, (node) => node instanceof HTMLElement && node.dataset.pinProbe !== undefined);
      expect(el.scrollTop).toBe(400);
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(arm()).not.toBe(whileWorking);
      act(() => store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })));
      const idleArm = arm();
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('i', 'assistant', 'i')] } })));
      // Idle pins on the commit. It does not keep arming a probe for later frames.
      expect(arm()).toBe(idleArm);
      act(() => store.setState((s) => ({
        sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'working' }, s2: makeSession({ id: 's2', projectId: 'p1', status: 'idle' }) },
        activeSessionByProject: { p1: 's2' },
        messages: { ...s.messages, s2: [msg('u2', 'user', 'other')] },
        messagesLoad: { ...s.messagesLoad, s2: { status: 'ready' as const, error: null } },
      })));
      expect(probe()).toBeTruthy();
      unmount();
      expect(probe()).toBeNull();
    } finally {
      ro.restore();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    }
  });

  it('reduced motion still pins from layout and does not start a frame loop', async () => {
    const ro = installResizeObserver();
    const prev = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('prefers-reduced-motion'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; }, onchange: null })) as typeof window.matchMedia;
    try {
      const { store } = renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      const geo = { scroll: 2000, client: 500 };
      fakeGeometry(el, geo);
      scrollTo(el, 1500);
      geo.scroll = 2200;
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('rm', 'assistant', 'rm')] } })));
      const arm = document.querySelector<HTMLElement>('[data-pin-probe]')?.dataset.arm;
      await nextFrame();
      await nextFrame();
      expect(document.querySelector<HTMLElement>('[data-pin-probe]')?.dataset.arm).toBe(arm);
      ro.resizeAll(800);
      expect(el.scrollTop).toBe(2200);
    } finally {
      window.matchMedia = prev;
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
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeInTheDocument(); // ticket 2023: away from the end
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
