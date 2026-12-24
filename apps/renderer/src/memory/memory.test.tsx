import { APP_MEMORY } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AppMemoryItem, AppMemoryPage } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { GivenPanel } from './GivenPanel';
import { MemoryPage } from './MemoryPage';
import { RememberDialog } from './RememberDialog';
import { MemorySuggestions } from './Suggestions';

const note = (over: Partial<AppMemoryItem> = {}): AppMemoryItem => ({
  id: 'n1', text: 'the mascot is a red fox', scope: 'you', projectId: null,
  sourceSessionId: 's1', sourceMessageId: 'm1', sourceTitle: 'Mascot chat', sourceAgent: 'claude',
  createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, enabled: true, agents: 'all',
  origin: 'remember', kind: 'note', ...over,
});

const page = (items: AppMemoryItem[], query?: string): AppMemoryPage => ({
  items: query ? items.filter((i) => i.text.includes(query)) : items,
  instructions: [{ scope: 'you', path: '.claude/CLAUDE.md', bytes: 12, readable: true, reason: null }],
  imports: [{ id: 'imp1', agent: 'claude', scope: 'you', path: '.claude/CLAUDE.md', title: 'CLAUDE.md', bytes: 12, excerpt: 'be brief' }],
  error: null,
});

describe('memory page', () => {
  it('lists a note, searches, switches it off, and copies an agent file in', async () => {
    const client = createFakeHost({
      'memory.page': (p) => page([note()], p.query),
      'memory.setEnabled': (p) => note({ enabled: p.enabled }),
      'memory.importCopy': () => note({ id: 'copied', origin: 'import', text: 'be brief' }),
    });
    const { user } = renderWithIdx(<MemoryPage />, { client });
    expect(await screen.findByText('the mascot is a red fox')).toBeTruthy();
    expect(screen.getByText(/Mascot chat/)).toBeTruthy();
    expect(screen.getByText(/Every agent/)).toBeTruthy();
    await user.type(screen.getByTestId('memory-search'), 'missing');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'memory.page' && (c.params as { query?: string }).query === 'missing')).toBe(true));
    expect(screen.getByText(APP_MEMORY.copy.emptySearch)).toBeTruthy();
    await user.clear(screen.getByTestId('memory-search'));
    await screen.findByText('the mascot is a red fox');
    await user.click(screen.getByTestId('memory-enabled-n1'));
    expect(client.calls.find((c) => c.method === 'memory.setEnabled')?.params).toEqual({ id: 'n1', enabled: false });
    await user.click(screen.getByTestId('memory-import-imp1'));
    expect(client.calls.find((c) => c.method === 'memory.importCopy')?.params).toMatchObject({ id: 'imp1', scope: 'you' });
  });

  it('on This project, lists the chat and what it last said', async () => {
    const session = makeSession({ id: 's1', projectId: 'p1', title: 'Mascot', preview: 'name the mascot' });
    const client = createFakeHost({ 'memory.page': () => page([]) });
    renderWithIdx(<MemoryPage />, {
      client,
      state: {
        view: 'memory', memoryScope: 'project', activeProjectId: 'p1',
        sessions: { s1: session },
        messages: { s1: [makeMessage({ role: 'assistant', sessionId: 's1', parts: [textPart('the mascot is a red fox')] })] },
      },
    });
    expect((await screen.findAllByText('Mascot')).length).toBeGreaterThan(0);
    expect(screen.getByText('the mascot is a red fox')).toBeTruthy();
    expect(screen.getByText('name the mascot')).toBeTruthy();
  });
});

describe('remember this', () => {
  it('saves the note for this project', async () => {
    const client = createFakeHost({ 'memory.save': () => note() });
    const { user, store } = renderWithIdx(<RememberDialog />, { client });
    store.setState({ remember: { text: 'the mascot is a red fox', sessionId: 's1', messageId: 'm1', projectId: 'p1', agent: 'claude', title: 'Mascot chat' } });
    await user.click(await screen.findByTestId('remember-save'));
    expect(client.calls.find((c) => c.method === 'memory.save')?.params).toMatchObject({
      text: 'the mascot is a red fox', scope: 'project', projectId: 'p1', sessionId: 's1', origin: 'remember',
    });
    expect(store.getState().remember).toBeNull();
  });

  it('refuses a note that is only a key and does not save it', async () => {
    const client = createFakeHost({ 'memory.save': () => note() });
    const { user, store } = renderWithIdx(<RememberDialog />, { client });
    store.setState({ remember: { text: '', sessionId: 's1', messageId: null, projectId: 'p1', agent: 'claude', title: null } });
    const box = await screen.findByTestId('remember-text');
    await user.type(box, 'sk-abcdefghijklmnopqrstuvwxyz');
    expect(screen.getByText(APP_MEMORY.copy.secretRefused)).toBeTruthy();
    expect(screen.getByTestId('remember-save')).toBeDisabled();
    expect(client.calls.some((c) => c.method === 'memory.save')).toBe(false);
  });
});

describe('end of chat suggestions', () => {
  it('saves only the line the person accepts', async () => {
    const client = createFakeHost({
      'memory.pending': () => ({ suggestions: [{ id: 'sg1', text: 'remember that the mascot is a red fox', kind: 'note' as const }] }),
      'memory.decide': () => ({ suggestions: [] }),
    });
    const { user } = renderWithIdx(<MemorySuggestions sessionId="s1" />, {
      client,
      state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } },
    });
    await user.click(await screen.findByRole('button', { name: APP_MEMORY.copy.toRemember(1) }));
    expect(screen.getByTestId('memory-suggestion-sg1')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: APP_MEMORY.copy.accept }));
    expect(client.calls.find((c) => c.method === 'memory.decide')?.params).toMatchObject({ sessionId: 's1', accept: ['sg1'], reject: [], scope: 'project' });
  });

  it('draws nothing when the host has no suggestions', async () => {
    const { queryByTestId } = renderWithIdx(<MemorySuggestions sessionId="s1" />);
    await waitFor(() => expect(queryByTestId('memory-suggestions')).toBeNull());
  });
});

describe('what this chat was given', () => {
  it('shows the exact text and opens the memory page for the project', async () => {
    const client = createFakeHost({
      'memory.given': () => ({
        at: 1, channel: 'system-prompt' as const, text: 'Notes saved in the app:\nthe mascot is a red fox', itemIds: ['n1'], instructions: [], agent: 'claude',
      }),
    });
    const { user, store } = renderWithIdx(<GivenPanel sessionId="s1" started />, {
      client,
      state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } },
    });
    expect(await screen.findByText(/the mascot is a red fox/)).toBeTruthy();
    expect(screen.getByText(APP_MEMORY.copy.givenSystem)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: APP_MEMORY.copy.openPage }));
    expect(store.getState().view).toBe('memory');
    expect(store.getState().memoryScope).toBe('project');
  });
});
