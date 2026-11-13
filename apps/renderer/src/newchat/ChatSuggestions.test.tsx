import { screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUGGEST } from '#config';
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
  it('asks the host after a pause with the typed text and this project, and shows the chips, words tier dimmer', async () => {
    const { client } = setup(() => [hit(), hit({ sessionId: 's2', tier: 'words', matched: ['socket', 'retry'] })]);
    act(() => { useNewChatText.setState({ key: P, text: 'continue IDX-702 please', attachments: 0 }); });
    const chips = await screen.findAllByRole('button');
    expect(chips.map((c) => c.getAttribute('data-suggestion-tier'))).toEqual(['ticket', 'words']);
    expect(chips[0]).toHaveTextContent(SUGGEST.copy.chip('Chat labels'));
    expect(client.calls.find((c) => c.method === 'session.suggest')?.params).toEqual({ text: 'continue IDX-702 please', projectId: P });
    expect(chips[1]!.className).toContain('text-muted-foreground');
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

  it('a chip is disabled while attachments are in the box (they would be left behind)', async () => {
    setup(() => [hit()]);
    act(() => { useNewChatText.setState({ key: P, text: 'IDX-702', attachments: 1 }); });
    const [chip] = await screen.findAllByRole('button');
    expect(chip).toBeDisabled();
    expect(chip).not.toHaveAttribute('title');
    expect(chip).toHaveAccessibleName(expect.stringContaining(SUGGEST.copy.attachmentsBlock));
  });

  it('choosing a chip opens that chat and sends the text there; nothing is sent before', async () => {
    const { user, client, store } = setup(() => [hit()]);
    act(() => { useNewChatText.setState({ key: P, text: 'continue IDX-702 please', attachments: 0 }); });
    const [chip] = await screen.findAllByRole('button');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    const clears: string[] = [];
    window.addEventListener('idx:composer-clear', (e) => clears.push((e as CustomEvent<string>).detail));
    await user.click(chip!);
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('s1'));
    expect(clears).toEqual([P]);
  });
});
