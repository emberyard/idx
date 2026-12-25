import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { nextFrame } from '../test/frame';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { ChatView } = await import('../app/ChatView');

const msg = (id: string, ts: number, role: 'user' | 'assistant' = 'assistant') => makeMessage({ id, sessionId: 's1', role, parts: [textPart(id)], ts });
const page = [msg('u5', 5, 'user'), msg('a6', 6), msg('u7', 7, 'user'), msg('a8', 8)];
const older = [msg('u1', 1, 'user'), msg('a2', 2), msg('u3', 3, 'user'), msg('a4', 4)];
const state = (status: 'idle' | 'working') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: page },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  history: { s1: { hasMore: true, loadingOlder: false } },
});
function fakeGeometry(el: HTMLElement, geo: { scroll: number; client: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => geo.scroll });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => geo.client });
}
const scroller = () => document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
const scrollTo = (el: HTMLElement, top: number) => { el.scrollTop = top; fireEvent.scroll(el); };
const prepend = (store: { setState: (f: (s: { messages: Record<string, typeof page> }) => object) => void }) =>
  act(() => { store.setState((s) => ({ messages: { s1: [...older, ...(s.messages.s1 ?? [])] } })); });
  await nextFrame();
const pill = () => screen.queryByRole('button', { name: 'Jump to latest' });

describe('Latest pill vs history paging', () => {
  for (const status of ['idle', 'working'] as const) {
    it(`${status}: an older page prepended while at the bottom keeps following (ResizeObserver re-pin intact), no pill`, async () => {
      const ro = installResizeObserver();
      try {
        const { store } = renderWithIdx(<ChatView />, { state: state(status) });
        const el = scroller();
        const geo = { scroll: 2000, client: 500 };
        fakeGeometry(el, geo);
        scrollTo(el, 1500);
        geo.scroll = 3000;
        prepend(store as never);
        await nextFrame();
        ro.resizeAll(900);
        expect(el.scrollTop).toBe(3000);
        expect(pill()).toBeNull();
        // the re-pin still works after the prepend
        geo.scroll = 3100;
        ro.resizeAll(900);
        expect(el.scrollTop).toBe(3100);
        expect(pill()).toBeNull();
      } finally { ro.restore(); }
    });
  }

  it('a burst of messages while following reads layout once when content is measured, not once per message or per frame', async () => {
    const ro = installResizeObserver();
    try {
      const { store } = renderWithIdx(<ChatView />, { state: state('working') });
      const el = scroller();
      let reads = 0;
      const geo = { scroll: 2000, client: 500 };
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => { reads++; return geo.scroll; } });
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => geo.client });
      scrollTo(el, 1500);
      reads = 0;
      for (let i = 0; i < 20; i++) {
        geo.scroll += 50;
        act(() => { store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg(`b${i}`, 100 + i)] } })); });
      }
      expect(reads).toBe(0); // no synchronous layout reads on commit
      const probe = document.querySelector<HTMLElement>('[data-pin-probe]');
      const arm = probe?.dataset.arm;
      await nextFrame();
      await nextFrame();
      expect(probe?.dataset.arm).toBe(arm); // the pin does not keep flipping on later frames
      ro.resizeAll(1, (node) => node instanceof HTMLElement && node.dataset.pinProbe !== undefined);
      expect(el.scrollTop).toBe(3000);
      expect(reads).toBeLessThanOrEqual(3) // ticket 2023: one more, for whether the reader is away from the end; still per burst, not per message;
    } finally { ro.restore(); }
  });

  it('idle: an older page prepended while scrolled up keeps the reading position', async () => {
    const { store } = renderWithIdx(<ChatView />, { state: state('idle') });
    const el = scroller();
    const geo = { scroll: 2000, client: 500 };
    fakeGeometry(el, geo);
    scrollTo(el, 1500);
    scrollTo(el, 100); // the reader scrolls up
    geo.scroll = 3000;
    prepend(store as never);
    await nextFrame();
    expect(screen.getByText('a2')).toBeInTheDocument();
    // not yanked to the bottom (the paging hook holds the read row; jsdom has no layout, so it stays put)
    expect(el.scrollTop).toBeLessThan(geo.scroll - geo.client);
    expect(pill()).not.toBeNull(); // ticket 2023: away from the end
    // new output below still counts
    act(() => { store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []), msg('u9', 9, 'user')] } })); });
    await nextFrame();
    expect(pill()).not.toBeNull();
  });
});
