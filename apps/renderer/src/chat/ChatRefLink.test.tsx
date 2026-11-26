import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_LINK } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { fireEvent } from '@testing-library/react';
import { renderWithIdx } from '../test/render';
import { linkTarget } from './links';
import { urlTransform } from './Markdown';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({ name: 'idx' }), codeToHtml: vi.fn(async (c: string) => `<pre><code>${c}</code></pre>`) }));
const { Markdown } = await import('./Markdown');
const { useToasts } = await import('../ui/Toast');

const ID = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';

describe('IDX-1497 a chat link in an answer opens that chat', () => {
  beforeEach(() => { useToasts.setState({ items: [] }); });
  it('an idx://chat link survives the Markdown url filter and reads as a chat target; tricks do not', () => {
    expect(urlTransform(`idx://chat/${ID}`)).toBe(`idx://chat/${ID}`);
    expect(linkTarget(`idx://chat/${ID}`)).toEqual({ kind: 'chat', id: ID });
    expect(urlTransform(`idx://chat/${ID}?send=rm`)).toBe('');
    expect(linkTarget(`idx://chat/${ID}?send=rm`)).toEqual({ kind: 'blocked' });
    expect(linkTarget('idx://pair?code=1')).toEqual({ kind: 'blocked' });
  });

  it('a click selects the chat', async () => {
    const s = makeSession({ id: ID, projectId: 'p1', title: 'Fix the login bug' });
    const { user, store } = renderWithIdx(<Markdown text={`See [Fix the login bug](idx://chat/${ID}).`} />, {
      client: createFakeHost({ 'session.list': () => [s] }),
      state: { sessions: { [ID]: s }, windowProjectIds: ['p1'] },
    });
    const link = await screen.findByRole('link', { name: 'Fix the login bug' });
    expect(link.getAttribute('data-chat-link')).toBe(ID);
    await user.click(link);
    await waitFor(() => expect(store.getState().activeSessionByProject['p1']).toBe(ID));
  });

  it('a chat this Mac does not have says so and opens nothing', async () => {
    const { user, store } = renderWithIdx(<Markdown text={`[Old](idx://chat/${ID})`} />, { client: createFakeHost({ 'session.list': () => [] }) });
    await user.click(await screen.findByRole('link', { name: 'Old' }));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === CHAT_LINK.copy.missing)).toBe(true));
    expect(store.getState().activeSessionByProject['p1']).toBeUndefined();
  });

  it('a chat with no project (its quick-chat project) that this window does not hold opens like its Chats row', async () => {
    const Q = 'b5a8c1d2-0000-4000-8000-00000000000a';
    const s = makeSession({ id: ID, projectId: Q, title: 'Quick question' });
    const { user, store, client } = renderWithIdx(<Markdown text={`[Quick question](idx://chat/${ID})`} />, {
      client: createFakeHost({ 'session.list': () => [s] }),
      state: { projects: { [Q]: makeProject({ id: Q, kind: 'sandbox', quick: true }) }, windowProjectIds: [Q] },
    });
    await user.click(await screen.findByRole('link', { name: 'Quick question' }));
    await waitFor(() => expect(store.getState().activeSessionByProject[Q]).toBe(ID));
    expect(client.calls.find((c) => c.method === 'session.list')?.params).toEqual({ includeArchived: true });
    expect(useToasts.getState().items.some((t) => t.title === CHAT_LINK.copy.missing)).toBe(false);
  });

  it('a failed lookup says so (never "not on this Mac") and opens nothing', async () => {
    const { user, store } = renderWithIdx(<Markdown text={`[Gone?](idx://chat/${ID})`} />, {
      client: createFakeHost({ 'session.list': () => { throw new Error('host down'); } }),
    });
    await user.click(await screen.findByRole('link', { name: 'Gone?' }));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === CHAT_LINK.copy.lookupFailed)).toBe(true));
    expect(Object.keys(store.getState().activeSessionByProject)).toEqual([]);
  });

  it('a middle click opens the chat in its own window; the link cannot be dragged and no activation follows the address', async () => {
    const s = makeSession({ id: ID, projectId: 'p1', title: 'Fix the login bug' });
    const popOut = vi.fn(async () => ({ ok: true as const }));
    pm().views.popOut = popOut as never;
    renderWithIdx(<Markdown text={`[Fix the login bug](idx://chat/${ID})`} />, { state: { sessions: { [ID]: s }, windowProjectIds: ['p1'] } });
    const link = await screen.findByRole('link', { name: 'Fix the login bug' });
    expect(link.getAttribute('draggable')).toBe('false');
    expect(fireEvent.dragStart(link)).toBe(false);
    expect(fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    await waitFor(() => expect(popOut).toHaveBeenCalledWith({ kind: 'session', projectId: 'p1', ref: { sessionId: ID } }));
    expect(fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }))).toBe(false);
    expect(popOut).toHaveBeenCalledTimes(1);
    expect(fireEvent.click(link, { metaKey: true })).toBe(false);
    await waitFor(() => expect(popOut).toHaveBeenCalledTimes(2));
    expect(pm().openExternal).not.toHaveBeenCalled();
  });
});
