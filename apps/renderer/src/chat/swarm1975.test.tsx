import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY, LONG_CHAT, RENDERER } from '#config';
import type { Message } from '../host/rpc';
import { trimPass } from '../store/trimHistory';
import { createFakeHost } from '../test/fakeHost';
import { makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { waitsForAnswer } from './calmTurns';
import { followTarget } from './follow';
import { buildTimeline } from './timeline';
import { sliceFor } from './transcriptWindow';

vi.mock('./LazyMarkdown', () => ({ LazyMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
const { Transcript } = await import('./Transcript');

const msg = (i: number, chat = 's1'): Message => ({ id: `${chat}-m${String(i).padStart(4, '0')}`, sessionId: chat, role: 'user', parts: [textPart(`msg ${i}`)], ts: 1000 + i });

describe('ticket 1975', () => {
  it('a jump to an old message mounts a part of the chat, and Latest brings the newest back', async () => {
    Element.prototype.scrollIntoView = () => undefined;
    const all = Array.from({ length: 1000 }, (_, i) => msg(i));
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    document.body.appendChild(scroller);
    const u = renderWithIdx(<Transcript sessionId="s1" />, {
      client: createFakeHost({ 'session.messages': async () => ({ messages: all, pendingPermissions: [] }) }),
      state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } },
    });
    scroller.appendChild(u.container);
    await screen.findByText('msg 999');
    const rows = () => scroller.querySelectorAll('[data-row-id]').length;
    await act(async () => { u.store.setState({ transcriptTarget: { sessionId: 's1', messageId: 's1-m0100', nonce: 1 } }); });
    expect(screen.getByText('msg 100')).toBeInTheDocument();
    expect(rows()).toBe(LONG_CHAT.tailPage + LONG_CHAT.tailRows);
    expect(scroller.dataset.moreBelow).toBe('1');
    fireEvent.click(screen.getByText(LONG_CHAT.showLater));
    expect(rows()).toBe(LONG_CHAT.tailPage * 2 + LONG_CHAT.tailRows);
    await act(async () => { scroller.dispatchEvent(new CustomEvent(RENDERER.showLatestEvent)); });
    expect(rows()).toBe(LONG_CHAT.tailRows);
    expect(screen.getByText('msg 999')).toBeInTheDocument();
    expect(scroller.dataset.moreBelow).toBe('');
    scroller.remove();
  });

  it('Latest ends at the newest row even when the row in view stays mounted', async () => {
    Element.prototype.scrollIntoView = () => undefined;
    const all = Array.from({ length: 200 }, (_, i) => msg(i));
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    document.body.appendChild(scroller);
    // jsdom has no layout: every mounted row is 100 px high in a 400 px view.
    const height = () => scroller.querySelectorAll('[data-row-id]').length * 100;
    let top = 0;
    Object.defineProperty(scroller, 'scrollHeight', { get: height });
    Object.defineProperty(scroller, 'clientHeight', { get: () => 400 });
    Object.defineProperty(scroller, 'scrollTop', { get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, height() - 400)); } });
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const at = [...scroller.querySelectorAll('[data-row-id]')].indexOf(this);
      const y = at < 0 ? 0 : at * 100 - top;
      return { top: y, bottom: at < 0 ? 400 : y + 100, height: at < 0 ? 400 : 100, left: 0, right: 0, width: 0, x: 0, y, toJSON: () => ({}) };
    });
    const u = renderWithIdx(<Transcript sessionId="s1" />, {
      client: createFakeHost({ 'session.messages': async () => ({ messages: all, pendingPermissions: [] }) }),
      state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } },
    });
    scroller.appendChild(u.container);
    await screen.findByText('msg 199');
    await act(async () => { u.store.setState({ transcriptTarget: { sessionId: 's1', messageId: 's1-m0050', nonce: 1 } }); });
    fireEvent.click(screen.getByText(LONG_CHAT.showLater));
    fireEvent.click(screen.getByText(LONG_CHAT.showLater));
    expect(scroller.dataset.moreBelow).toBe('1');
    await act(async () => {
      scroller.scrollTop = scroller.scrollHeight;
      scroller.dispatchEvent(new CustomEvent(RENDERER.showLatestEvent));
    });
    expect(scroller.dataset.moreBelow).toBe('');
    expect(scroller.scrollTop).toBe(scroller.scrollHeight - 400);
    rects.mockRestore();
    scroller.remove();
  });

  it('a hit near the end still mounts to the end', () => {
    expect(sliceFor(1000, 990, 32, 48)).toBeNull();
    expect(sliceFor(1000, 10, 32, 48)).toEqual({ start: 0, end: 58 });
  });

  it('a working chat this window never read is cut to its newest pages; a read one and a queued one are not', () => {
    const list = (id: string) => Array.from({ length: 1000 }, (_, i) => msg(i, id));
    const queued = list('q');
    queued[999] = { ...queued[999]!, queued: true };
    const sessions = Object.fromEntries(['n', 'r', 'q'].map((id) => [id, makeSession({ id, status: 'working' })]));
    const { store } = renderWithIdx(<div />, { state: { sessions, messages: { n: list('n'), r: list('r'), q: queued }, messagesLoad: { r: { status: 'ready', error: null } }, history: { r: { hasMore: true, loadingOlder: false } }, connection: 'open' } });
    const away = new Map<string, number>();
    trimPass(store, away, 0);
    trimPass(store, away, HISTORY.trim.awayMs + 1);
    expect(store.getState().messages.n!.length).toBe(HISTORY.trim.keepPages * HISTORY.pageSize);
    expect(store.getState().messages.n!.at(-1)!.id).toBe('n-m0999');
    expect(store.getState().messages.r).toHaveLength(1000);
    expect(store.getState().messages.q).toHaveLength(1000);
  });

  it('a waiting question never opens its own step', () => {
    const run: Message[] = [msg(0), { id: 'a', sessionId: 's1', role: 'assistant', ts: 2000, parts: [
      { type: 'tool_use', id: 'r1', name: 'Read', input: {} }, { type: 'tool_result', toolUseId: 'r1', output: 'ok', isError: false },
      { type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [] } },
    ] }];
    expect(followTarget(buildTimeline(run, true))?.openId).toBe('r1');
    expect(waitsForAnswer({ name: 'AskUserQuestion', output: 'yes' })).toBe(false);
  });
});
