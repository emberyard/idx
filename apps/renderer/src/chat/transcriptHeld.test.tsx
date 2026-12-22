import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONG_CHAT } from '#config';
import type { Message } from '../host/rpc';
import { upsertMessage } from '../store/reduce';
import { createFakeHost } from '../test/fakeHost';
import { makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { heldStart } from './transcriptWindow';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { Transcript } = await import('./Transcript');

const ROW = 100;
const VIEW = 500;
const msg = (i: number): Message => ({ id: `m${String(i).padStart(4, '0')}`, sessionId: 's1', role: 'user', parts: [textPart(`msg ${i}`)], ts: 1000 + i });
afterEach(() => { vi.restoreAllMocks(); });

/** jsdom has no layout: every row is `ROW` tall and sits where its place in the log puts it. */
async function open(n: number) {
  const client = createFakeHost({ 'session.messages': async () => ({ messages: Array.from({ length: n }, (_, i) => msg(i)), pendingPermissions: [] }) });
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  document.body.appendChild(scroller);
  const rows = () => [...scroller.querySelectorAll('[data-row-id]')];
  let top = 0;
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => VIEW });
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => rows().length * ROW });
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, v); } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const i = rows().indexOf(this);
    const y = i < 0 ? 0 : i * ROW - top;
    return { top: y, bottom: i < 0 ? 0 : y + ROW, left: 0, right: 0, width: 0, height: i < 0 ? 0 : ROW, x: 0, y, toJSON: () => ({}) };
  });
  const utils = renderWithIdx(<Transcript sessionId="s1" />, { client, state: { activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) } } });
  scroller.appendChild(utils.container);
  await screen.findByText(`msg ${n - 1}`);
  const add = (from: number, count: number) => { for (let i = from; i < from + count; i++) act(() => { utils.store.setState((s) => ({ messages: { ...s.messages, s1: upsertMessage(s.messages.s1!, msg(i)) } })); }); };
  /** What the reader sees at the top edge. */
  const eye = () => rows().find((r) => r.getBoundingClientRect().bottom > 0)!.textContent;
  const scrollTo = (v: number) => { act(() => { scroller.scrollTop = v; }); fireEvent.scroll(scroller); };
  return { ...utils, scroller, add, eye, scrollTo, rows };
}

describe('ticket 1869 reading back while the agent adds rows', () => {
  it('the text under the eye does not move, and the window trims again at the bottom', async () => {
    const t = await open(200);
    t.scrollTo(2000);
    const before = t.eye();
    t.add(200, 6);
    expect(t.eye()).toBe(before);
    expect(t.rows()).toHaveLength(LONG_CHAT.tailRows + 6);
    t.scrollTo(t.scroller.scrollHeight - VIEW);
    t.add(206, 1);
    expect(t.rows()).toHaveLength(LONG_CHAT.tailRows);
  });

  it('a reader at the bottom keeps the same number of rows mounted', async () => {
    const t = await open(200);
    t.scrollTo(t.scroller.scrollHeight - VIEW);
    t.add(200, 3);
    expect(t.rows()).toHaveLength(LONG_CHAT.tailRows);
  });

  it('the upper bound trims above the row in view, never at or past it', () => {
    expect(heldStart(300, 10, 300, 32, () => 200)).toBe(10);
    expect(heldStart(400, 10, 300, 32, () => 200)).toBe(100);
    expect(heldStart(400, 10, 300, 32, () => 60)).toBe(28);
    expect(heldStart(400, 10, 300, 32, () => -1)).toBe(10);
  });
});
