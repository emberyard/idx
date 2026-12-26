import { REVIEW } from '@idx/protocol/config-review';
import { cleanup, screen, within } from '@testing-library/react';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY, START_OVER, WORK_ROW } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const session = makeSession({ id: 's1', projectId: 'p1', status: 'idle' });
const base = { activeProjectId: 'p1', sessions: { s1: session } };

describe('Transcript', () => {
  it('no session selected', () => {
    renderWithIdx(<Transcript sessionId={null} />, { state: base });
    expect(screen.getByRole('status')).toHaveTextContent('Start a chat');
  });
  it('loads the newest page on mount and shows loading only when slow', async () => {
    const client = createFakeHost({ 'session.messages': () => new Promise(() => {}) });
    renderWithIdx(<Transcript sessionId="s1" />, { client, state: base });
    expect(client.calls[0]).toEqual({ method: 'session.messages', params: { sessionId: 's1', limit: HISTORY.pageSize } });
    // the skeleton appears only once the first page is slow (HISTORY.skeletonDelayMs)
    expect(screen.queryByRole('status', { name: 'Loading transcript' })).toBeNull();
    expect(await screen.findByRole('status', { name: 'Loading transcript' })).toBeInTheDocument();
  });
  it('error offers retry', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { ...base, messagesLoad: { s1: { status: 'error', error: 'resume failed' } } },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('resume failed');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(client.calls.at(-1)?.method).toBe('session.messages');
  });
  it('empty session', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: [] }, messagesLoad: { s1: { status: 'ready', error: null } } } });
    // IDX-1259 (#1146): the greeting is for a new chat only; an opened chat with nothing in it says so quietly, centred.
    // ticket 1803: the kit EmptyState (page) with a hint; the message box is the action.
    const status = screen.getByTestId('no-messages-empty');
    expect(status).toHaveAttribute('data-kit', 'empty-state');
    expect(status).toHaveAttribute('data-variant', 'page');
    expect(status).toHaveTextContent(START_OVER.copy.noMessagesYet);
    expect(status).toHaveTextContent(START_OVER.copy.noMessagesHint);
    expect(screen.queryByText(START_OVER.copy.emptyChatTitle)).toBeNull();
  });
  it('populated: bubble, folded work, prose, changed files → Open diff', async () => {
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('add farewell')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'greet.js', old_string: 'a', new_string: 'b' } }], ts: 2 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Added it.'), { type: 'worked', durationMs: 11_000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }], diff: true }], ts: 3 }),
    ];
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { ...base, activeSessionByProject: { p1: 's1' }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } } },
    });
    const log = screen.getByRole('log', { name: 'Transcript' });
    // IDX-1139: rows start at the top. Bottom-packing walked every row up as the reply grew.
    expect(log.className).toContain('justify-start');
    expect(log.className).not.toContain('justify-end');
    expect(screen.getByText('add farewell').closest('[data-bubble]')).not.toBeNull();
    // The finished turn's work row is no longer a fold button (one-line step rows); its steps are tested in their own files.
    expect(screen.getByText('Added it.')).toBeInTheDocument();
    // ticket 2031: the words open the list of files, and a file's row (a 24px target or more, IDX-1150) opens its changes.
    await user.click(screen.getByTestId('turn-end-head'));
    const open = within(screen.getByTestId('result-block')).getByRole('button', { name: `${REVIEW.copy.openDiff}: greet.js` });
    expect(open).toHaveClass('min-h-control-sm');
    // ticket 1798: the changed files are a chip on the answer's action row, not a card.
    expect(screen.queryByTestId('turn-end-card')).toBeNull();
    await user.click(open);
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a2', path: 'greet.js' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' }); // ticket 1930: Changes is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('changes');
  });
  it('hides Open diff when the host holds no snapshots for that turn', () => {
    const messages = [
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [{ type: 'worked', durationMs: 1000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }] }], ts: 3 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } } } });
    expect(screen.getByText('1 file changed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: WORK_ROW.openDiff })).toBeNull();
  });
});

describe('answer actions', () => {
  const finished = [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('add farewell')], ts: 1 }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Added **it**.')], ts: 2 }),
  ];
  const ready = (status: 'idle' | 'working' = 'idle', extra = {}) => ({
    ...base, sessions: { s1: { ...session, status, providerSessionId: 'prov-1', ...extra } },
    messages: { s1: finished }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
  });
  it('a finished answer has Copy (markdown) and a More menu holding Retry and Fork, all keyboard reachable', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: ready() });
    const row = screen.getByRole('group', { name: 'Answer actions' });
    await user.click(within(row).getByRole('button', { name: 'Copy answer' }));
    expect(await navigator.clipboard.readText()).toBe('Added **it**.');
    await user.click(within(row).getByRole('button', { name: 'More answer actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Retry' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'add farewell', attachments: [] } });
    (client.handlers as Record<string, () => unknown>)['session.fork'] = () => ({ ...session, id: 's2', title: 'fork' });
    await user.click(within(row).getByRole('button', { name: 'More answer actions' }));
    await user.click(screen.getByRole('menuitem', { name: /Fork chat/ }));
    expect(client.calls).toContainEqual({ method: 'session.fork', params: { sessionId: 's1' } });
  });
  it('no actions on a streaming answer; Retry waits while a turn runs', async () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: ready('working') });
    expect(screen.queryByRole('group', { name: 'Answer actions' })).toBeNull();
    const two = [...finished, makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('more')], ts: 3 })];
    cleanup();
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: { ...ready('working'), messages: { s1: two } } });
    await user.click(within(screen.getByRole('group', { name: 'Answer actions' })).getByRole('button', { name: 'More answer actions' }));
    expect(screen.getByRole('menuitem', { name: 'Retry' })).toHaveAttribute('aria-disabled', 'true');
  });
  it('Fork is disabled until the session has provider history', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: { ...ready(), sessions: { s1: session } } });
    await user.click(within(screen.getByRole('group', { name: 'Answer actions' })).getByRole('button', { name: 'More answer actions' }));
    expect(screen.getByRole('menuitem', { name: /Fork chat/ })).toHaveAttribute('aria-disabled', 'true');
  });
});
