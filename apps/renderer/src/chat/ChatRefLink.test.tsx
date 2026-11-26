import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CHAT_LINK } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { linkTarget } from './links';
import { urlTransform } from './Markdown';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({ name: 'idx' }), codeToHtml: vi.fn(async (c: string) => `<pre><code>${c}</code></pre>`) }));
const { Markdown } = await import('./Markdown');
const { useToasts } = await import('../ui/Toast');

const ID = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';

describe('IDX-1497 a chat link in an answer opens that chat', () => {
  it('an idx://chat link survives the Markdown url filter and reads as a chat target; tricks do not', () => {
    expect(urlTransform(`idx://chat/${ID}`)).toBe(`idx://chat/${ID}`);
    expect(linkTarget(`idx://chat/${ID}`)).toEqual({ kind: 'chat', id: ID });
    expect(urlTransform(`idx://chat/${ID}?send=rm`)).toBe('');
    expect(linkTarget(`idx://chat/${ID}?send=rm`)).toEqual({ kind: 'blocked' });
    expect(linkTarget('idx://pair?code=1')).toEqual({ kind: 'blocked' });
  });

  it('a click selects the chat; the link names it on hover', async () => {
    const s = makeSession({ id: ID, projectId: 'p1', title: 'Fix the login bug' });
    const { user, store } = renderWithIdx(<Markdown text={`See [Fix the login bug](idx://chat/${ID}).`} />, {
      client: createFakeHost({ 'session.list': () => [s] }),
      state: { sessions: { [ID]: s }, windowProjectIds: ['p1'] },
    });
    const link = await screen.findByRole('link', { name: 'Fix the login bug' });
    expect(link.getAttribute('data-chat-link')).toBe(ID);
    expect(link.getAttribute('title')).toBe(CHAT_LINK.copy.openTip('Fix the login bug'));
    await user.click(link);
    await waitFor(() => expect(store.getState().activeSessionByProject['p1']).toBe(ID));
  });

  it('a chat this Mac does not have says so and opens nothing', async () => {
    const { user, store } = renderWithIdx(<Markdown text={`[Old](idx://chat/${ID})`} />, { client: createFakeHost({ 'session.list': () => [] }) });
    await user.click(await screen.findByRole('link', { name: 'Old' }));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === CHAT_LINK.copy.missing)).toBe(true));
    expect(store.getState().activeSessionByProject['p1']).toBeUndefined();
  });
});
