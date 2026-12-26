import { screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUGGEST, WORDS } from '#config';
import type { ChatSuggestion } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useNewChatText } from '../store/newChatText';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ChatSuggestions } from './ChatSuggestions';

/** ticket 705 O2: suggestions under the New chat box. Suggest only: nothing is sent unless a chip is chosen. */

const P = '11111111-1111-4111-8111-111111111111';
const hit = (o: Partial<ChatSuggestion> = {}): ChatSuggestion => ({ sessionId: 's1', projectId: P, tier: 'ticket', matched: ['IDX-702'], lastAt: Date.now() - 3_600_000, ...o });

afterEach(() => { usePrefs.setState({ ...DEFAULT_PREFS }); useNewChatText.setState({ key: null, text: '', attachments: 0 }); });

function setup(handler: () => ChatSuggestion[]) {
  const client = createFakeHost({ 'session.suggest': handler });
  const utils = renderWithIdx(<ChatSuggestions />, {
    client,
    state: { activeProjectId: P, projects: { [P]: makeProject({ id: P, name: 'idx', kind: 'repo' }) }, sessions: { s1: makeSession({ id: 's1', projectId: P, title: 'Chat labels' }), s2: makeSession({ id: 's2', projectId: P, title: 'Socket work' }) } },
  });
  return { ...utils, client };
}

describe('New chat suggestions', () => {
  const openList = async (user: ReturnType<typeof setup>['user']) => user.click(await screen.findByRole('button', { name: /like this/ }));
  const rows = () => screen.getAllByRole('menuitem');

  it('asks the host after a pause with the typed text and this project; one chip counts them and its list names them', async () => {
    const { user, client } = setup(() => [hit(), hit({ sessionId: 's2', tier: 'words', matched: ['socket', 'retry'] })]);
    act(() => { useNewChatText.setState({ key: P, text: 'continue IDX-702 please', attachments: 0 }); });
    const chip = await screen.findByRole('button', { name: /like this/ });
    expect(chip).toHaveTextContent(WORDS.newChat.pastLikeThis(2));
    await user.click(chip);
    expect(rows()[0]).toHaveTextContent(SUGGEST.copy.chip('Chat labels'));
    expect(rows()[1]).toHaveTextContent(SUGGEST.copy.tier.words);
    expect(client.calls.find((c) => c.method === 'session.suggest')?.params).toEqual({ text: 'continue IDX-702 please', projectId: P });
  });

  it('shows nothing for an empty box, another draft, or with the setting off', async () => {
    const handler = vi.fn(() => [hit()]);
    setup(handler);
    act(() => { useNewChatText.setState({ key: 'other', text: 'IDX-702', attachments: 0 }); });
    await act(async () => { await new Promise((r) => setTimeout(r, SUGGEST.debounceMs + 50)); });
    expect(screen.queryAllByRole('button')).toEqual([]);
    act(() => { usePrefs.setState({ newChatSuggest: false }); useNewChatText.setState({ key: P, text: 'IDX-702', attachments: 0 }); });
    await act(async () => { await new Promise((r) => setTimeout(r, SUGGEST.debounceMs + 50)); });
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(handler).not.toHaveBeenCalled();
  });

  it('a row is disabled while attachments are in the box (they would be left behind)', async () => {
    const { user } = setup(() => [hit()]);
    act(() => { useNewChatText.setState({ key: P, text: 'IDX-702', attachments: 1 }); });
    await openList(user);
    expect(rows()[0]).toHaveAttribute('aria-disabled', 'true');
    expect(rows()[0]).toHaveTextContent(SUGGEST.copy.attachmentsBlock);
  });

  it('choosing a row opens that chat and sends the text there; the chip alone sends nothing', async () => {
    const { user, client, store } = setup(() => [hit()]);
    act(() => { useNewChatText.setState({ key: P, text: 'continue IDX-702 please', attachments: 0 }); });
    await openList(user);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    const clears: string[] = [];
    window.addEventListener('idx:composer-clear', (e) => clears.push((e as CustomEvent<string>).detail));
    await user.click(rows()[0]!);
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('s1'));
    expect(clears).toEqual([P]);
  });
});
