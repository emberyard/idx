import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_ON_ROW } from '#config';
import { fakeDrop } from '../test/fakeDrop';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { SessionRow } from './SessionRow';

/** ticket 1879: a file dropped on a chat row opens that chat with the file in its box; nothing is sent. */

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
function setup(extra: Partial<Parameters<typeof makeSession>[0]> = {}) {
  const session = makeSession({ id: 's2', projectId: 'p1', title: 'Other', ...extra });
  const r = renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
    state: {
      activeProjectId: 'p1', view: 'chat', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
      sessions: { s2: session, s1: makeSession({ id: 's1', projectId: 'p1' }) }, activeSessionByProject: { p1: 's1' },
    },
  });
  return { ...r, row: document.querySelector<HTMLElement>('[data-chat-row="s2"]')! };
}
beforeEach(() => { useToasts.setState({ items: [] }); vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/tmp/${f.name}`); });

describe('files dropped on a chat row', () => {
  it('opens the chat with the file for its box, and sends nothing', async () => {
    const { row, store, client } = setup();
    const drag = { dataTransfer: fakeDrop([{ name: 'notes.txt', type: 'text/plain' }]) };
    expect(fireEvent.dragOver(row, drag)).toBe(false);
    expect(row.hasAttribute('data-file-over')).toBe(true);
    fireEvent.drop(row, drag);
    await flush();
    expect(store.getState().activeSessionByProject.p1).toBe('s2');
    expect(store.getState().composerAttach?.paths).toEqual(['/tmp/notes.txt']);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });

  it('a chat that runs in a terminal refuses with the reason and is not opened', async () => {
    const { row, store } = setup({ handoff: { since: 1 } as never });
    fireEvent.drop(row, { dataTransfer: fakeDrop([{ name: 'notes.txt', type: 'text/plain' }]) });
    await flush();
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([DROP_ON_ROW.terminalOnly]);
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
    expect(store.getState().composerAttach).toBeNull();
  });

  it('a folder is left to the window, and a row drag (no files) is not touched', () => {
    const { row, store } = setup();
    fireEvent.drop(row, { dataTransfer: fakeDrop([{ name: 'src', dir: true }]) });
    fireEvent.drop(row, { dataTransfer: { types: ['text/plain'], getData: () => '' } });
    expect(store.getState().composerAttach).toBeNull();
    expect(screen.queryByText(DROP_ON_ROW.terminalOnly)).toBeNull();
  });
});
