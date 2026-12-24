import { SENDING } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getShipUi, resetShipStore } from '../ship/shipStore';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const turn = (n: number, file: string) => [
  makeMessage({ id: `u${n}`, sessionId: 's1', role: 'user', parts: [textPart(`ask ${n}`)], ts: n * 10 }),
  makeMessage({ id: `a${n}`, sessionId: 's1', role: 'assistant', parts: [textPart(`answer ${n}`)], ts: n * 10 + 1 }),
  makeMessage({ id: `turn:${n}`, sessionId: 's1', role: 'system', ts: n * 10 + 2, parts: [{ type: 'worked', durationMs: 5000, toolCount: 1 }, { type: 'files_changed', files: [{ path: file, add: 1, del: 0 }] }] }),
];

describe('ticket 1940: one result block on every reply with changes', () => {
  beforeEach(() => resetShipStore());
  it('an older reply keeps its file list, and Commit only while its own file is changed; no second files card is drawn', async () => {
    const client = createFakeHost({
      'git.status': () => ({ repo: true, branch: 'feat/x', copy: false, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 2, dirtyFiles: ['a.txt', 'notes.md'], folder: '/proj', lastCommit: null }),
    });
    renderWithIdx(<Transcript sessionId="s1" />, { client, state: {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', path: '/proj' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: [...turn(1, '/proj/a.txt'), ...turn(2, '/proj/b.txt')] }, messagesLoad: { s1: { status: 'ready', error: null } },
    } });
    const blocks = screen.getAllByTestId('result-block');
    expect(blocks).toHaveLength(2);
    expect(document.querySelector('[data-testid="turn-end-card"]')).toBeNull();
    const older = blocks[0]!;
    await waitFor(() => expect(within(older).getByTestId('result-commit')).toHaveTextContent(REVIEW.copy.card.commit));
    fireEvent.click(within(older).getByTestId('turn-end-head'));
    expect(older.querySelector('[data-changed-file="a.txt"]')).not.toBeNull();
    expect(within(blocks[1]!).queryByTestId('result-commit')).toBeNull();
    expect(screen.queryByRole('button', { name: SENDING.withdraw.takeBack })).toBeNull();
  });

  it('an older reply whose files were committed offers no Commit, whatever else the folder holds', async () => {
    const client = createFakeHost({
      'git.status': () => ({ repo: true, branch: 'feat/x', copy: false, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 1, dirtyFiles: ['notes.md'], folder: '/proj', lastCommit: null }),
    });
    renderWithIdx(<Transcript sessionId="s1" />, { client, state: {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', path: '/proj' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: [...turn(1, '/proj/a.txt'), ...turn(2, '/proj/b.txt')] }, messagesLoad: { s1: { status: 'ready', error: null } },
    } });
    await waitFor(() => expect(getShipUi('s1').git?.dirty).toBe(1));
    expect(within(screen.getAllByTestId('result-block')[0]!).queryByTestId('result-commit')).toBeNull();
  });
});
