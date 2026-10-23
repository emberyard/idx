import { SENDING, sendingCopyFor } from '#config';
import { act, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const prompt = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first')], ts: 1 });
const q = (id: string, text: string, ts: number, as: 'next' | 'now' = 'next') =>
  makeMessage({ id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts, queued: true, queuedAs: as });
const state = (messages: ReturnType<typeof makeMessage>[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
  messages: { s1: messages }, messagesLoad: { s1: ready },
});
const three = () => state([prompt, q('q1', 'one', 2), q('q2', 'two', 3), q('q3', 'three', 4)]);
const bubble = (text: string) => screen.getByText(text).closest('[data-queued]') as HTMLElement;
/** jsdom has no DragEvent, so the pointer position and the transfer are put on the event by hand. */
const at = (ev: Event, clientY: number, dataTransfer: unknown): Event => { Object.defineProperty(ev, 'clientY', { value: clientY }); return Object.assign(ev, { dataTransfer }); };
const reorderCalls = (calls: Array<{ method: string; params: unknown }>) => calls.filter((c) => c.method === 'session.reorderQueued');

describe('ticket 340: reorder the queued messages', () => {
  it('one queued message has no reorder controls and keeps its calm state line', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, q('q1', 'one', 2)]) });
    expect(document.querySelector('[data-queue-reorder]')).toBeNull();
    expect(screen.getByText(sendingCopyFor('claude').state.sent)).toBeInTheDocument();
  });

  it('several: each says its place in line; the ends cannot move past the ends; Edit and Cancel are where they were', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    expect(within(bubble('one')).getByText(new RegExp(`^${SENDING.queue.position(1, 3)}`))).toBeInTheDocument();
    expect(within(bubble('three')).getByText(new RegExp(`^${SENDING.queue.position(3, 3)}`))).toBeInTheDocument();
    expect(within(bubble('one')).getByRole('button', { name: SENDING.queue.moveEarlier })).toBeDisabled();
    expect(within(bubble('one')).getByRole('button', { name: SENDING.queue.moveLater })).toBeEnabled();
    expect(within(bubble('three')).getByRole('button', { name: SENDING.queue.moveLater })).toBeDisabled();
    expect(within(bubble('two')).getByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(within(bubble('two')).getByRole('button', { name: 'Cancel' })).toBeEnabled();
    const labels = [...bubble('two').querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(labels.slice(-2)).toEqual(['Edit', 'Cancel']); // the destructive pair stays last, away from the arrows
  });

  it('Move later asks the host for the new order; the list does not move until the host says so (never silently)', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    await user.click(within(bubble('one')).getByRole('button', { name: SENDING.queue.moveLater }));
    expect(reorderCalls(client.calls)).toEqual([{ method: 'session.reorderQueued', params: { sessionId: 's1', order: ['q2', 'q1', 'q3'] } }]);
    expect([...document.querySelectorAll('[data-queued]')].map((e) => e.textContent?.includes('one'))).toEqual([true, false, false]);
  });

  it('Option + Down / Up on the handle does the same, by keyboard', async () => {
    const { client } = renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    const handle = within(bubble('two')).getByRole('button', { name: SENDING.queue.handleLabel(2, 3) });
    fireEvent.keyDown(handle, { key: 'ArrowDown', altKey: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    fireEvent.keyDown(handle, { key: 'ArrowUp', altKey: true });
    expect(reorderCalls(client.calls).map((c) => (c.params as { order: string[] }).order)).toEqual([['q1', 'q3', 'q2'], ['q2', 'q1', 'q3']]);
    fireEvent.keyDown(handle, { key: 'ArrowUp' }); // plain arrows are not ours
    expect(reorderCalls(client.calls)).toHaveLength(2);
  });

  it('drag: dropping on the top half of another puts it before; the bottom half, after', async () => {
    const { client } = renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    const dt = { data: {} as Record<string, string>, types: [] as string[], effectAllowed: 'all', dropEffect: 'none', setData(k: string, v: string) { this.data[k] = v; this.types.push(k); }, getData(k: string) { return this.data[k] ?? ''; } };
    const handle = within(bubble('three')).getByRole('button', { name: SENDING.queue.handleLabel(3, 3) });
    fireEvent(handle, Object.assign(createEvent.dragStart(handle), { dataTransfer: dt }));
    const target = bubble('one');
    target.getBoundingClientRect = () => ({ top: 0, height: 40, left: 0, width: 100, bottom: 40, right: 100, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent(target, at(createEvent.dragOver(target), 5, dt));
    expect(target).toHaveAttribute('data-drop', 'above');
    fireEvent(target, at(createEvent.drop(target), 5, dt));
    expect(reorderCalls(client.calls).at(-1)?.params).toEqual({ sessionId: 's1', order: ['q3', 'q1', 'q2'] });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    fireEvent(target, at(createEvent.dragOver(target), 35, dt));
    expect(target).toHaveAttribute('data-drop', 'below');
    fireEvent(target, at(createEvent.drop(target), 35, dt));
    expect(reorderCalls(client.calls).at(-1)?.params).toEqual({ sessionId: 's1', order: ['q1', 'q3', 'q2'] });
  });

  it('a drag from another chat or from outside does nothing', () => {
    const { client } = renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    const target = bubble('one');
    const other = { types: ['application/x-idx-queued'], getData: () => JSON.stringify({ sessionId: 'other', id: 'q3' }), dropEffect: 'none' };
    fireEvent(target, at(createEvent.drop(target), 5, other));
    const file = { types: ['Files'], getData: () => '', dropEffect: 'none' };
    fireEvent(target, Object.assign(createEvent.dragOver(target), { dataTransfer: file }));
    expect(reorderCalls(client.calls)).toHaveLength(0);
    expect(target).not.toHaveAttribute('data-drop');
  });

  it('Send now and Send are two lines: a message does not move past one sent the other way', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([prompt, q('q1', 'one', 2, 'now'), q('q2', 'two', 3), q('q3', 'three', 4)]) });
    expect(within(bubble('one')).getByRole('button', { name: SENDING.queue.moveLater })).toBeDisabled();
    expect(within(bubble('two')).getByRole('button', { name: SENDING.queue.moveEarlier })).toBeDisabled();
    expect(within(bubble('two')).getByRole('button', { name: SENDING.queue.moveLater })).toBeEnabled();
  });

  it('when the agent already read one, a toast says so (the rest follow your order)', async () => {
    useToasts.setState({ items: [] });
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: three() });
    client.handlers['session.reorderQueued'] = () => ({ order: ['q2', 'q3'], read: ['q1'] });
    await user.click(within(bubble('one')).getByRole('button', { name: SENDING.queue.moveLater }));
    await act(async () => { await Promise.resolve(); });
    expect(useToasts.getState().items.map((t) => t.title)).toContain(SENDING.queue.alreadyRead(1));
  });
});
