import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import type { Message } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { Transcript } = await import('./Transcript');

/** A host holding `n` messages that pages exactly like the real one: (ts, id) cursor, oldest-first pages. */
function pagedHost(n: number, opts: { hold?: boolean } = {}) {
  // ts collide in pairs so page boundaries cut through equal timestamps
  const all: Message[] = Array.from({ length: n }, (_, i) => ({
    id: `m${String(i).padStart(5, '0')}`, sessionId: 's1', role: i % 2 ? 'assistant' : 'user', parts: [textPart(`msg ${i}`)], ts: 1000 + Math.floor(i / 2),
  }));
  const gates: Array<() => void> = [];
  const client = createFakeHost({
    'session.messages': async ({ beforeTs, beforeId, limit }) => {
      if (opts.hold) await new Promise<void>((r) => gates.push(r));
      let end = all.length;
      if (beforeTs !== undefined) {
        const at = beforeId === undefined ? -1 : all.findIndex((m) => m.id === beforeId && m.ts === beforeTs);
        end = at >= 0 ? at : all.findIndex((m) => m.ts >= beforeTs);
        if (end < 0) end = all.length;
      }
      const lim = limit ?? 200;
      return { messages: all.slice(Math.max(0, end - lim), end), pendingPermissions: [] };
    },
  });
  return { client, all, release: () => gates.splice(0).forEach((g) => g()) };
}

/** jsdom has no layout: give the scroller a size and a settable scroll position. */
function fakeScroller(el: HTMLElement, height: () => number) {
  let top = 0;
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: height });
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, v); } });
}

function renderPaged(n: number, opts: { hold?: boolean } = {}) {
  const host = pagedHost(n, opts);
  let root: HTMLElement | null = null;
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  document.body.appendChild(scroller);
  // every transcript row is 100 tall
  fakeScroller(scroller, () => (root?.querySelector('[role=log]')?.children.length ?? 0) * 100);
  const utils = renderWithIdx(<Transcript sessionId="s1" />, {
    client: host.client,
    state: { activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } },
  });
  // move the rendered tree inside the fake scroller
  scroller.appendChild(utils.container);
  root = utils.container;
  return { ...utils, ...host, scroller };
}
const messageCalls = (c: { calls: { method: string; params: unknown }[] }) => c.calls.filter((x) => x.method === 'session.messages');

describe('Transcript history paging', () => {
  it('a 2000-message session mounts only the newest page, bottom-anchored', async () => {
    const t = renderPaged(2000);
    await screen.findByText('msg 1999');
    expect(messageCalls(t.client)[0]?.params).toEqual({ sessionId: 's1', limit: HISTORY.pageSize });
    const rows = t.container.querySelector('[role=log]')!.children.length;
    expect(rows).toBeLessThanOrEqual(HISTORY.pageSize + 1);
    expect(screen.queryByText('msg 1939')).toBeNull();
    expect(t.scroller.scrollHeight).toBeGreaterThan(0);
    expect(t.scroller.scrollTop).toBe(t.scroller.scrollHeight);
  });

  it('scrolling near the top prepends the previous page once, with no refetch loop, until a short page', async () => {
    const t = renderPaged(HISTORY.pageSize * 2 + 5, { hold: true });
    t.release();
    await screen.findByText(`msg ${HISTORY.pageSize * 2 + 4}`);
    expect(messageCalls(t.client)).toHaveLength(1); // landed at the bottom: nothing older requested yet
    // The tail mounts first. Reaching the top opens another local page and keeps your place. Reaching the top again, once that page is on screen, asks for the older server page.
    const atTop = () => { act(() => { t.scroller.scrollTop = 0; }); fireEvent.scroll(t.scroller); };
    atTop();
    atTop();
    for (let i = 0; i < 4; i++) fireEvent.scroll(t.scroller);
    await waitFor(() => expect(messageCalls(t.client)).toHaveLength(2));
    expect(screen.getByText('Loading earlier…')).toBeInTheDocument();
    for (let i = 0; i < 5; i++) fireEvent.scroll(t.scroller);
    expect(messageCalls(t.client)).toHaveLength(2);
    const second = messageCalls(t.client)[1]!.params as { beforeTs: number; beforeId: string };
    expect(second.beforeId).toBe(`m${String(HISTORY.pageSize + 5).padStart(5, '0')}`);
    await act(async () => { t.release(); });
    await screen.findByText(`msg ${HISTORY.pageSize + 5}`);
    await waitFor(() => expect(screen.queryByText('Loading earlier…')).toBeNull());
    // scrolling up again asks for page 3. The tail anchor has already spent the scroll offset on the local rows.
    for (let i = 0; i < 8 && messageCalls(t.client).length < 3; i++) atTop();
    // third page is short (5) → afterwards nothing more is requested
    await waitFor(() => expect(messageCalls(t.client)).toHaveLength(3));
    await act(async () => { t.release(); });
    for (let i = 0; i < 8 && !screen.queryByText('msg 0'); i++) atTop();
    await screen.findByText('msg 0');
    for (let i = 0; i < 5; i++) fireEvent.scroll(t.scroller);
    await new Promise((r) => setTimeout(r, 20));
    expect(messageCalls(t.client)).toHaveLength(3);
    // every message exactly once, in order, across equal-ts page boundaries
    const texts = [...t.container.querySelectorAll('[role=log] [data-row-id]')].map((r) => /msg \d+/.exec(r.textContent ?? '')?.[0]).filter((x) => x !== undefined);
    expect(texts).toEqual(Array.from({ length: HISTORY.pageSize * 2 + 5 }, (_, i) => `msg ${i}`));
  });

  it('a prepended page keeps the row being read in place (scrollTop moves by exactly the inserted height)', async () => {
    const t = renderPaged(HISTORY.pageSize * 2, { hold: true });
    // rows get layout: each row is 100 tall, stacked in DOM order, offset by the scroll position
    const rectOf = (el: Element) => {
      const log = t.container.querySelector('[role=log]')!;
      const i = [...log.children].indexOf(el);
      const top = i * 100 - t.scroller.scrollTop;
      return { top, bottom: top + 100, left: 0, right: 0, width: 0, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    };
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === t.scroller) return { top: 0, bottom: 500, left: 0, right: 0, width: 0, height: 500, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      return rectOf(this);
    });
    try {
      t.release();
      await screen.findByText(`msg ${HISTORY.pageSize * 2 - 1}`);
      act(() => { t.scroller.scrollTop = 0; });
      fireEvent.scroll(t.scroller);
      act(() => { t.scroller.scrollTop = 250; }); // reading somewhere near the top of the loaded page
      fireEvent.scroll(t.scroller);
      await waitFor(() => expect(messageCalls(t.client)).toHaveLength(2));
      const log = t.container.querySelector('[role=log]')!;
      const readingIdx = Math.floor(250 / 100);
      const reading = log.children[readingIdx]!;
      const beforeTop = reading.getBoundingClientRect().top;
      await act(async () => { t.release(); });
      expect(reading.isConnected).toBe(true);
      expect(reading.getBoundingClientRect().top).toBe(beforeTop);
    } finally { spy.mockRestore(); }
  });

  it('the first page shows no skeleton when it lands quickly', async () => {
    const t = renderPaged(10);
    expect(screen.queryByRole('status', { name: 'Loading transcript' })).toBeNull();
    await screen.findByText('msg 9');
    expect(messageCalls(t.client)).toHaveLength(1);
  });
});
