import { usePaneStore } from '../panes/paneStore';
import { CHANGED_FILES } from '#config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PANES_ASK } from '@idx/protocol/config-panes';
import { REVIEW } from '@idx/protocol/config-review';
import { act, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FileDiff } from '../host/rpc';
import { installResizeObserver } from '../test/resizeObserver';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { RightPanel } from '../panel/RightPanel';
import { bigPatch, conflict, file, reviewHost, reviewState, result, smallPatch, twoHunks } from '../test/reviewHost';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { ChangesView, resetScopeMemory } from './ChangesView';
import { tipOf } from '../test/tooltip';

const C = REVIEW.copy;
// ticket 2034: the per-change strip is drawn only for a file with two or more changes.
const twoChanges = () => file('src/sort.py', { patch: twoHunks, hunkHashes: ['h1', 'h2'], add: 2, del: 2 });
const view = (client = reviewHost(), state = reviewState()) => renderWithIdx(<ChangesView projectId="p1" />, { client, state });
const ready = async () => { await screen.findByTestId('diff-body'); };
// IDX-1247: in the stacked layout the file list starts closed (each file shows once, as its diff header); the summary opens it.
const openList = async () => {
  await screen.findByTestId('diff-body');
  if (screen.queryByTestId('file-list')) return;
  fireEvent.click(within(screen.getByTestId('scope-bar')).getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: C.fileList }));
};
// ticket 2034: the three scopes are one menu.
const scopeItem = async (label: string) => {
  fireEvent.click(screen.getByTestId('scope-chip'));
  return screen.findByRole('menuitemcheckbox', { name: label });
};
const pickScope = async (label: string) => {
  const item = await scopeItem(label);
  fireEvent.click(item);
  // A scope this chat cannot show is dimmed with its reason: the press does nothing.
  if (item.getAttribute('aria-disabled') === 'true') fireEvent.keyDown(item, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
};
const rowsReady = (n: number) => waitFor(() => expect(screen.getAllByTestId('changes-file-row')).toHaveLength(n));
const has = async (text: string) => { await waitFor(() => expect(screen.queryAllByText(text).length).toBeGreaterThan(0)); };
const expandAll = async (user: ReturnType<typeof view>['user']) => {
  await waitFor(() => expect(screen.getAllByTestId('file-header').every((h) => h.querySelector('[aria-expanded="false"]'))).toBe(true), { timeout: 15_000 });
  await user.click(within(screen.getByTestId('scope-bar')).getByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Expand all' }));
};
const lacks = (text: string) => expect(screen.queryAllByText(text)).toHaveLength(0);
const calls = (client: { calls: { method: string; params: unknown }[] }, m: string) => client.calls.filter((c) => c.method === m);

afterEach(() => { useToasts.setState({ items: [] }); resetScopeMemory(); window.localStorage.clear(); });

describe('changes-view', () => {
  it('shows every changed file with its counts and the diff', async () => {
    const client = reviewHost({ files: [file('src/sort.py'), file('README.md', { add: 3, del: 0, patch: '@@ -1,0 +1,3 @@\n+a\n+b\n+c\n', status: 'modified', hunkHashes: ['r1'] })] });
    view(client);
    await ready();
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-scope', 'turn');
    expect(client.calls.find((c) => c.method === 'session.changes')?.params).toEqual({ sessionId: 's1', scope: 'turn', messageId: 'a1' });
    expect(screen.queryByTestId('changes-file-row')).toBeNull();
    await openList();
    const rows = screen.getAllByTestId('changes-file-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('sort.py');
    expect(rows[0]).toHaveTextContent('+1');
    expect(rows[0]).toHaveTextContent('−1');
    expect(rows[1]!.textContent).not.toContain('−0');
    expect(screen.getAllByTestId('diff-row').map((r) => r.dataset.kind)).toContain('del');
    expect(screen.getByTestId('ship-bar')).toBeInTheDocument();
  });
  it('says so when the chat has no changes, without asking the host', () => {
    const client = reviewHost();
    view(client, { ...reviewState(), messages: { s1: [] } });
    expect(screen.getByRole('status')).toHaveTextContent(C.emptyChat);
    expect(calls(client, 'session.changes')).toHaveLength(0);
  });
  it('IDX-1183 UX-41: a turn the card lists but that has no copy to compare with opens on Since last commit, with its files, and says why', async () => {
    const base = reviewState();
    const msgs = [{ id: 'a1', sessionId: 's1', role: 'assistant' as const, ts: 1, parts: [{ type: 'files_changed' as const, files: [{ path: '/repo/src/sort.py', add: 2, del: 0 }] }] }];
    const client = reviewHost({ files: [file('src/sort.py')] });
    view(client, { ...base, messages: { s1: msgs } } as never);
    await ready();
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-scope', 'commit');
    expect(screen.getByTestId('scope-fallback-note')).toHaveTextContent(C.turnFellBack);
    // IDX-1247: one file is listed once, as its header in the diff (no list row and no summary repeating it).
    expect(screen.queryByTestId('changes-file-row')).toBeNull();
    expect(screen.getAllByTestId('file-header')).toHaveLength(1);
    expect(screen.queryByText(C.turnNotSaved)).toBeNull();
    expect(calls(client, 'session.changes').every((c) => (c.params as { scope: string }).scope === 'commit')).toBe(true);
  });
  it('IDX-1183 UX-41: a scope somebody chose is kept, never replaced by the fallback', async () => {
    const base = reviewState();
    const msgs = [{ id: 'a1', sessionId: 's1', role: 'assistant' as const, ts: 1, parts: [{ type: 'files_changed' as const, files: [{ path: '/repo/src/sort.py', add: 2, del: 0 }] }] }];
    const { user } = view(reviewHost(), { ...base, messages: { s1: msgs } } as never);
    await ready();
    await pickScope(C.scope.turn);
    expect(await screen.findByTestId('changes-card-files')).toHaveTextContent('src/sort.py');
    expect(screen.getByTestId('changes-card-reason')).toHaveTextContent(CHANGED_FILES.diffGone);
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-scope', 'turn');
    expect(screen.queryByTestId('scope-fallback-note')).toBeNull();
  });
  it('IDX-1183 UX-44: Accept stages: the marks are read again at once for the card and the commit sheet, and no file is written', async () => {
    const client = reviewHost({ files: [twoChanges()] });
    const { user } = view(client);
    await ready();
    const before = calls(client, 'review.get').length;
    await user.click(screen.getAllByTestId('hunk-accept')[0]!);
    await waitFor(() => expect(calls(client, 'review.get').length).toBeGreaterThan(before));
    expect(client.marks).toEqual([{ path: 'src/sort.py', hunkHash: 'h1' }]);
    expect(calls(client, 'session.revert')).toHaveLength(0);
    expect(client.disk['src/sort.py']).toBe('new');
  });
  it('IDX-1183 UX-45: Revert file exists once per file (its header), not again on the list row', async () => {
    view();
    await ready();
    expect(screen.getAllByRole('button', { name: /^Undo file src\/sort\.py/ })).toHaveLength(1);
    expect(screen.queryByTestId('file-list')).toBeNull();
  });
  it('IDX-1183 UX-43: a file that is new since the last commit offers only "Delete file"; one change has no strip of its own', async () => {
    const client = reviewHost({ byScope: { commit: result([file('notes.txt', { status: 'added', patch: '@@ -0,0 +1,1 @@\n+hi\n', add: 1, del: 0, hunkHashes: ['n1'] })], { source: 'git' }) } });
    const { user } = view(client);
    await ready();
    await pickScope(C.scope.commit);
    await has('notes.txt');
    const head = document.querySelector('[data-testid="file-header"][data-path-id="notes.txt"]') as HTMLElement;
    expect(within(head).queryByTestId('file-revert')).toBeNull();
    await user.click(within(head).getByTestId('file-more'));
    expect(screen.getByRole('menuitem', { name: C.deleteFile })).toBeInTheDocument();
    expect(screen.queryByTestId('hunk-revert')).toBeNull();
    expect(screen.queryByTestId('hunk-header')).toBeNull();
    expect(within(head).getByTestId('file-accept')).toBeInTheDocument();
  });
  it('an empty turn, an error with Retry, and a vanished turn copy', async () => {
    const empty = reviewHost({ files: [] });
    const a = view(empty);
    // The card lists src/sort.py, so an empty diff does not say the turn changed nothing.
    expect(await screen.findByTestId('changes-card-files')).toHaveTextContent('src/sort.py');
    a.unmount();
    let fail = true;
    const err = reviewHost({ overrides: { 'session.changes': () => (fail ? Promise.reject(new Error('Unknown diff: chat-claude:f5')) : result([file('src/sort.py')])) } });
    const { user } = view(err);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(CHANGED_FILES.diffGone);
    expect(alert).not.toHaveTextContent('chat-claude:f5');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await ready();
  });
  it('loading is a skeleton, and a scope the host cannot show says why', async () => {
    const client = reviewHost({ overrides: { 'session.changes': () => ({ ...result([]), unavailable: C.scopeDisabled.snapshotsOff }) } });
    view(client);
    expect(screen.getByRole('status', { name: 'Loading diff' })).toBeInTheDocument();
    // This turn cannot be shown, so Review falls to Since last commit (this host says the same for it): the reason is on screen either way.
    await waitFor(() => expect(screen.getByText(C.scopeDisabled.snapshotsOff)).toBeInTheDocument());
  });
});

describe('changes-file-row', () => {
  it('status letters with their words: new, deleted, renamed, modified', async () => {
    view(reviewHost({ files: [
      file('a.ts', { status: 'added', patch: '@@ -0,0 +1,1 @@\n+x\n', add: 1, del: 0 }),
      file('b.ts', { status: 'deleted', patch: '@@ -1,1 +0,0 @@\n-x\n', add: 0, del: 1 }),
      file('src/new.ts', { oldPath: 'src/old.ts' }),
      file('c.ts'),
    ] }));
    await ready();
    await openList();
    await rowsReady(4);
    const rows = screen.getAllByTestId('changes-file-row');
    expect(within(rows[0]!).getByLabelText('Added')).toHaveTextContent('A');
    expect(within(rows[1]!).getByLabelText('Deleted')).toHaveTextContent('D');
    expect(within(rows[2]!).getByLabelText('Renamed')).toHaveTextContent('R');
    expect(rows[2]).toHaveTextContent('src/old.ts → src/new.ts');
    expect(within(rows[3]!).getByLabelText('Modified')).toHaveTextContent('M');
  });
  it('a click scrolls the diff to that file and marks it', async () => {
    const client = reviewHost({ files: [file('a.ts'), file('b.ts', { hunkHashes: ['b1'] })] });
    const { user } = view(client);
    await ready();
    await openList();
    await user.click(screen.getByRole('button', { name: 'Show b.ts' }));
    expect(document.querySelector('[data-testid="file-header"][data-path-id="b.ts"]')).toHaveAttribute('data-target', 'true');
  });
  it('the arrow keys move between file rows', async () => {
    const { user } = view(reviewHost({ files: [file('a.ts'), file('b.ts'), file('c.ts')] }));
    await ready();
    await openList();
    screen.getByTestId('file-list').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getAllByTestId('changes-file-row').map((r) => r.dataset.active)).toEqual([undefined, undefined, 'true']);
    await user.keyboard('{Home}');
    expect(screen.getAllByTestId('changes-file-row')[0]).toHaveAttribute('data-active', 'true');
  });
  it('shows an accepted file with a check and its comment count', async () => {
    const client = reviewHost({ files: [file('a.ts'), file('b.ts', { hunkHashes: ['b1'] })] });
    const { user } = view(client);
    await ready();
    await openList();
    await user.click(screen.getAllByTestId('file-accept')[0]!);
    const row = (await screen.findAllByTestId('changes-file-row'))[0]!;
    await waitFor(() => expect(row).toHaveAttribute('data-accepted', 'true'));
    expect(within(row).getByLabelText(C.accepted)).toBeInTheDocument();
  });
});

describe('changes-scope', () => {
  it('three scopes; switching never shows another scope\'s files and a late answer is dropped', async () => {
    let releaseTurn: (v: unknown) => void = () => undefined;
    let first = true;
    const commit = result([file('git-only.ts')], { source: 'git' });
    const client = reviewHost({ overrides: {
      'session.changes': (p) => {
        if (p.scope === 'turn' && first) { first = false; return result([file('turn-only.ts')]); }
        if (p.scope === 'turn') return new Promise((r) => { releaseTurn = r; }).then(() => result([file('late-turn.ts')]));
        return new Promise((r) => setTimeout(() => r(commit), 250));
      },
    } });
    const { user } = view(client);
    await has('turn-only.ts');
    await pickScope(C.scope.commit);
    // while the other scope loads, nothing of This turn is on screen
    lacks('turn-only.ts');
    expect(screen.getByRole('status', { name: 'Loading diff' })).toBeInTheDocument();
    await has('git-only.ts');
    expect(calls(client, 'session.changes').map((c) => (c.params as { scope: string }).scope)).toEqual(['turn', 'commit']);
    await pickScope(C.scope.turn);
    await pickScope(C.scope.commit);
    await act(async () => { releaseTurn(null); });
    lacks('late-turn.ts');
    await has('git-only.ts');
  });
  it('ticket 1871: the file list holds the chat\'s own files, not those folded under Not from this chat', async () => {
    const client = reviewHost({ byScope: {
      commit: result([file('mine.ts', { add: 2, del: 1 }), file('other.ts', { add: 1, del: 0 }), file('theirs.ts', { add: 5, del: 4, hunkHashes: ['t1'] })], { source: 'git', chatFiles: ['mine.ts', 'other.ts'] }),
    } });
    const { user } = view(client);
    await ready();
    await pickScope(C.scope.commit);
    await openList();
    await rowsReady(2);
  });
  it('Since last commit tags files this chat never touched; Whole chat is read only', async () => {
    const client = reviewHost({ byScope: {
      commit: result([file('mine.ts'), file('theirs.ts', { hunkHashes: ['t1'] })], { source: 'git', chatFiles: ['mine.ts'] }),
      chat: result([file('mine.ts')], { source: 'shadow' }),
    } });
    const { user } = view(client);
    await ready();
    await pickScope(C.scope.commit);
    await openList();
    expect(await screen.findByTestId('outside-chat-toggle')).toBeInTheDocument();
    expect(within(screen.getByTestId('file-list')).queryByText('theirs.ts')).toBeNull();
    expect(screen.getByTestId('outside-chat-toggle')).toHaveTextContent(`${C.notFromChat} (1)`);
    expect(document.querySelector('[data-testid="file-header"][data-path-id="theirs.ts"]')).toBeNull();
    await user.click(screen.getByTestId('outside-chat-toggle'));
    expect(within(screen.getByTestId('file-list')).getByText('theirs.ts')).toBeInTheDocument();
    expect(screen.getAllByTestId('not-from-chat')).toHaveLength(1);
    await pickScope(C.scope.chat);
    expect(screen.queryByTestId('read-only-note')).toBeNull();
    expect(screen.queryByText(C.chatReadOnly)).toBeNull();
    await ready();
    expect(screen.queryByTestId('hunk-revert')).toBeNull();
    expect(screen.queryByTestId('hunk-accept')).toBeNull();
    expect(screen.queryByTestId('file-revert')).toBeNull();
    // but comments are allowed there
    await waitFor(() => expect(screen.getAllByTestId('comment-add').length).toBeGreaterThan(0));
  });
  it('IDX-1183 R3-05: a chat that is not a git repository, with the turn copy gone, shows the card\'s files and one reason in every scope', async () => {
    const gone = { ...result([]), unavailable: CHANGED_FILES.diffGone };
    const client = reviewHost({ overrides: {
      'git.status': () => ({ repo: false, branch: '', copy: false, protected: false, defaultBranch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, lastCommit: null }),
      'session.changes': (p) => (p.scope === 'chat' ? result([]) : p.scope === 'commit' ? { ...result([]), unavailable: C.scopeDisabled.notGit } : gone),
    } });
    const { user } = view(client);
    const story = async () => {
      const box = await screen.findByTestId('changes-card-files');
      expect(box).toHaveTextContent('src/sort.py');
      expect(screen.getByTestId('changes-card-reason')).toHaveTextContent(CHANGED_FILES.diffGone);
      expect(screen.queryByText(C.emptyChat)).toBeNull();
      expect(screen.queryByText(C.scopeDisabled.notGit)).toBeNull();
      expect(screen.queryByTestId('read-only-note')).toBeNull();
    };
    await story();
    await pickScope(C.scope.commit);
    await story();
    await pickScope(C.scope.chat);
    await story();
    await pickScope(C.scope.turn);
    await story();
  });
  it('a folder that is not a repository disables Since last commit with its reason', async () => {
    const client = reviewHost({ overrides: { 'git.status': () => ({ repo: false, branch: '', copy: false, protected: false, defaultBranch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, lastCommit: null }) } });
    const state = reviewState();
    state.messages.s1 = [];
    view(client, state);
    await waitFor(() => expect(calls(client, 'git.status')).not.toHaveLength(0));
    const item = await scopeItem(C.scope.commit);
    await waitFor(() => expect(item).toHaveAttribute('aria-disabled', 'true'));
  });
  it('the turn picker names the turn and asks for it', async () => {
    const state = reviewState();
    state.messages.s1.push({ ...state.messages.s1[0]!, id: 'a2', parts: [{ type: 'files_changed', files: [{ path: 'b.ts', add: 1, del: 0 }], diff: true }] });
    const client = reviewHost();
    const { user } = view(client, state);
    await ready();
    await user.click(screen.getByTestId('scope-chip'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: C.scopeTurnPick(1, 1) }));
    await waitFor(() => expect((calls(client, 'session.changes').at(-1)!.params as { messageId: string }).messageId).toBe('a1'));
  });
});

describe('hunk-accept', () => {
  it('accept never changes a file: only review.accept is called, the hunk folds to its header, and it toggles back', async () => {
    const client = reviewHost({ files: [file('src/sort.py', { patch: twoHunks, add: 2, del: 2, hunkHashes: ['h1', 'h2'] })] });
    const { user } = view(client);
    await ready();
    const before = JSON.stringify(client.disk);
    expect(screen.getAllByTestId('diff-row')).toHaveLength(8);
    await user.click(screen.getAllByTestId('hunk-accept')[0]!);
    await waitFor(() => expect(screen.getAllByTestId('diff-row')).toHaveLength(4));
    expect(calls(client, 'review.accept')[0]!.params).toEqual({ sessionId: 's1', path: 'src/sort.py', hunkHash: 'h1', on: true });
    expect(client.calls.filter((c) => c.method.startsWith('session.revert') || c.method === 'session.send' || c.method.startsWith('git.commit'))).toHaveLength(0);
    expect(JSON.stringify(client.disk)).toBe(before);
    const first = document.querySelector('[data-testid="hunk-header"][data-hunk="h1"]')!;
    expect(first).toHaveAttribute('data-accepted', 'true');
    expect(first).toHaveTextContent(C.accepted);
    // the next hunk that is not accepted is where the cursor goes
    expect(document.querySelector('[data-testid="hunk-header"][data-hunk="h2"]')).toHaveAttribute('data-cursor', 'true');
    // press again = unaccept
    await user.click(within(first as HTMLElement).getByTestId('hunk-accept'));
    await waitFor(() => expect(screen.getAllByTestId('diff-row')).toHaveLength(8));
    expect(calls(client, 'review.accept').at(-1)!.params).toEqual({ sessionId: 's1', path: 'src/sort.py', hunkHash: 'h1', on: false });
  });
  it('accept file marks the file and every hunk shows Accepted; marks survive a reload of the view', async () => {
    const client = reviewHost({ files: [file('src/sort.py', { patch: twoHunks, add: 2, del: 2, hunkHashes: ['h1', 'h2'] })] });
    const { user, unmount } = view(client);
    await ready();
    await user.click(screen.getByTestId('file-accept'));
    await waitFor(() => expect(screen.getAllByTestId('hunk-header').every((h) => h.dataset.accepted === 'true')).toBe(true));
    expect(calls(client, 'review.accept')[0]!.params).toEqual({ sessionId: 's1', path: 'src/sort.py', on: true });
    unmount();
    view(client);
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('hunk-header').every((h) => h.dataset.accepted === 'true')).toBe(true));
  });
});

describe('hunk-revert and file-revert', () => {
  it('revert asks nothing, writes the old side, and the undo really restores the bytes', async () => {
    const client = reviewHost({ files: [file('src/sort.py', { patch: twoHunks, add: 2, del: 2, hunkHashes: ['h1', 'h2'] })] });
    const { user } = view(client);
    await ready();
    expect(client.disk['src/sort.py']).toBe('new');
    await user.click(screen.getAllByTestId('hunk-revert')[1]!);
    // no dialog, one call, with the hunk index and its hash
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(calls(client, 'session.revert')).toHaveLength(1));
    expect(calls(client, 'session.revert')[0]!.params).toEqual({ sessionId: 's1', messageId: 'a1', path: 'src/sort.py', hunk: 1, hunkHash: 'h2' });
    expect(client.disk['src/sort.py']).toBe('old');
    const header = await waitFor(() => { const h = document.querySelector('[data-testid="hunk-header"][data-hunk="h2"]')!; expect(h).toHaveAttribute('data-reverted', 'true'); return h as HTMLElement; });
    expect(header).toHaveTextContent(C.reverted);
    expect(useToasts.getState().items.map((t) => t.title)).toContain(C.revertToast(2, 'sort.py'));
    // Undo revert on the header
    await user.click(within(header).getByTestId('hunk-undo-revert'));
    await waitFor(() => expect(calls(client, 'session.revertUndo')).toHaveLength(1));
    expect(calls(client, 'session.revertUndo')[0]!.params).toEqual({ sessionId: 's1', undoToken: 'u1' });
    expect(client.disk['src/sort.py']).toBe('new');
    await waitFor(() => expect(document.querySelector('[data-testid="hunk-header"][data-hunk="h2"]')).not.toHaveAttribute('data-reverted'));
  });
  it('the row Undo restores too, and an undo after a later edit is refused without writing', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await user.click(screen.getByTestId('file-revert'));
    await waitFor(() => expect(client.disk['src/sort.py']).toBe('old'));
    expect(calls(client, 'session.revert')[0]!.params).toEqual({ sessionId: 's1', messageId: 'a1', path: 'src/sort.py' });
    client.disk['src/sort.py'] = 'edited by the agent';
    // One undo control for one action: the row's "Undo revert" (the toast only confirms).
    expect(useToasts.getState().items.some((t) => t.action?.label === 'Undo')).toBe(false);
    await user.click(screen.getByTestId('file-undo-revert'));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.tone === 'error')).toBe(true));
    expect(client.disk['src/sort.py']).toBe('edited by the agent');
  });
  it('a revert in Since last commit says which scope to the host, and an untracked file asks first (Medium)', async () => {
    const client = reviewHost({ byScope: { commit: result([file('notes.txt', { status: 'added', patch: '@@ -0,0 +1,1 @@\n+hi\n', add: 1, del: 0, hunkHashes: ['n1'] }), file('src/sort.py')], { source: 'git' }) } });
    const { user } = view(client);
    await ready();
    await pickScope(C.scope.commit);
    await has('notes.txt');
    const notes = document.querySelector('[data-testid="file-header"][data-path-id="notes.txt"]') as HTMLElement;
    await user.click(within(notes).getByTestId('file-more'));
    await user.click(screen.getByRole('menuitem', { name: C.deleteFile }));
    expect(await screen.findByTestId('untracked-confirm')).toHaveTextContent(C.untrackedRevert);
    expect(calls(client, 'session.revert')).toHaveLength(0);
    await user.click(screen.getByTestId('untracked-delete'));
    await waitFor(() => expect(calls(client, 'session.revert')).toHaveLength(1));
    expect(calls(client, 'session.revert')[0]!.params).toMatchObject({ path: 'notes.txt', scope: 'commit' });
    const tracked = document.querySelector('[data-testid="file-header"][data-path-id="src/sort.py"]') as HTMLElement;
    await user.click(within(tracked).getByTestId('file-revert'));
    await waitFor(() => expect(calls(client, 'session.revert')).toHaveLength(2));
    expect(calls(client, 'session.revert')[1]!.params).toMatchObject({ path: 'src/sort.py', scope: 'commit' });
  });
  it('Whitespace hidden: per-hunk Revert and Accept are off with the reason, and the host is asked without whitespace', async () => {
    const client = reviewHost({ files: [twoChanges()] });
    const { user } = view(client);
    await ready();
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: C.whitespace }));
    await waitFor(() => expect((calls(client, 'session.changes').at(-1)!.params as { ignoreWhitespace?: boolean }).ignoreWhitespace).toBe(true));
    expect(screen.getAllByTestId('hunk-revert')[0]!).toBeDisabled();
    expect(screen.getAllByTestId('hunk-accept')[0]!).toBeDisabled();
    expect(screen.getAllByTestId('hunk-revert')[0]!).toHaveAttribute('aria-description', C.needWhitespace);
    expect(tipOf(screen.getAllByTestId('hunk-revert')[0]!.closest('span.inline-flex')!)).toBe(C.needWhitespace); // disabled Button: the wrapper span is the hover target
    await user.click(screen.getAllByTestId('hunk-revert')[0]!);
    expect(calls(client, 'session.revert')).toHaveLength(0);
  });
});

describe('revert-refused', () => {
  it('shows the reason and the way on in the hunk header, writes nothing, leaves the view consistent', async () => {
    const client = reviewHost({ files: [twoChanges()], overrides: { 'session.revert': () => Promise.reject(conflict()) } });
    const { user } = view(client);
    await ready();
    const before = JSON.stringify(client.disk);
    await user.click(screen.getAllByTestId('hunk-revert')[0]!);
    const note = await screen.findByTestId('revert-refused');
    expect(note).toHaveTextContent(C.revertRefused);
    expect(within(note).getByRole('button', { name: C.showInSinceLastCommit })).toBeInTheDocument();
    expect(JSON.stringify(client.disk)).toBe(before);
    // nothing is marked reverted; the lines are still there
    expect(document.querySelector('[data-reverted]')).toBeNull();
    expect(screen.getAllByTestId('diff-row')).toHaveLength(8);
    expect(useToasts.getState().items.some((t) => t.tone === 'error')).toBe(false);
    await user.click(screen.getByTestId('show-in-commit'));
    await waitFor(() => expect(screen.getByTestId('changes-view')).toHaveAttribute('data-scope', 'commit'));
    expect(calls(client, 'session.changes').at(-1)!.params).toMatchObject({ scope: 'commit' });
  });
});

describe('IDX-1247 one control row, readable paths, no cut-off lines', () => {
  it('long lines wrap by default; the wrap switch is a visible button in the control row and is remembered', async () => {
    const { user } = view();
    await ready();
    const wrap = within(screen.getByTestId('scope-bar')).getByTestId('wrap-toggle');
    expect(wrap).toHaveAttribute('aria-pressed', 'true');
    await user.click(wrap);
    expect(wrap).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem('idx:changes:wrap:p1')).toBe('0');
  });
  it('a file outside the project reads from ~, its folder is cut at the start and the whole path is the hover title', async () => {
    view(reviewHost({ files: [file('/Users/me/other-copy/apps/web/app/page.tsx')] }));
    await ready();
    const head = screen.getByTestId('file-header');
    expect(head.querySelector('[data-path]')).toHaveAttribute('aria-description', '~/other-copy/apps/web/app/page.tsx');
    expect(tipOf(head.querySelector('[data-path]')!)).toBe('~/other-copy/apps/web/app/page.tsx');
    expect(head.querySelector('[data-path-dir]')).toHaveTextContent('~/other-copy/apps/web/app');
    expect(head.querySelector('[data-path-dir]')).toHaveClass('[direction:rtl]');
  });
  it('a file inside the project reads relative to it', async () => {
    view(reviewHost({ files: [file('/work/idx/src/sort.py')] }));
    await ready();
    expect(screen.getByTestId('file-header').querySelector('[data-path-dir]')).toHaveTextContent(/^src$/);
  });
});

describe('layout', () => {
  const ro = installResizeObserver();
  afterEach(() => ro.restore());
  it('below 1000 wide the layout is forced to Unified; at 1100 the files become a column and Split is the default', async () => {
    view();
    await ready();
    ro.resizeAll(900);
    // IDX-1247: too narrow for Split, the layout switch is not shown at all (a disabled half was noise in the one control row).
    await waitFor(() => expect(screen.queryByRole('radio', { name: C.split })).toBeNull());
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-mode', 'unified');
    ro.resizeAll(1200);
    await waitFor(() => expect(screen.getByTestId('changes-view')).toHaveAttribute('data-layout', 'column'));
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-mode', 'split');
    expect(screen.getAllByTestId('split-row').length).toBeGreaterThan(0);
  });
  it('unified then split on request', async () => {
    const { user } = view();
    await ready();
    ro.resizeAll(1050);
    await waitFor(() => expect(screen.getByRole('radio', { name: C.split })).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(screen.getByRole('radio', { name: C.split }));
    expect(screen.getAllByTestId('split-row')).toHaveLength(3);
    await user.click(screen.getByRole('radio', { name: C.unified }));
    expect(screen.getAllByTestId('diff-row')).toHaveLength(4);
  });
});

describe('placeholders and folds', () => {
  it('a binary or too-large file shows its size when the host sends it (IDX-1183)', async () => {
    const client = reviewHost({ files: [file('logo.png', { kind: 'binary', patch: '', add: 0, del: 0, size: 4096 } as never), file('big.bin', { kind: 'too_large', patch: '', add: 0, del: 0, size: 3 * 1024 * 1024 } as never)] });
    view(client);
    await ready();
    await waitFor(() => expect(screen.getByTestId('note-binary')).toHaveTextContent('Binary file · 4 KB'));
    expect(screen.getByTestId('note-large')).toHaveTextContent(C.tooLarge('3 MB'));
  });
  it('folded files are remembered per chat across a reload (IDX-1183)', async () => {
    window.localStorage.clear();
    const { user, unmount } = view();
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('file-header').length).toBeGreaterThan(0));
    await user.click(within(screen.getAllByTestId('file-header')[0]!).getByRole('button', { name: /^Fold / }));
    await waitFor(() => expect(window.localStorage.getItem('idx.changes.folded.s1')).toContain('src/sort.py'));
    unmount();
    view();
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('file-header')[0]!.querySelector('[aria-expanded="false"]')).not.toBeNull());
  });
  it('binary, too large, generated and a very long file', async () => {
    view(reviewHost({ files: [
      file('logo.png', { kind: 'binary', patch: '24 KB → 31 KB', add: 0, del: 0 }),
      file('dump.sql', { kind: 'too_large', patch: '2.4 MB', add: 0, del: 0 }),
      file('pnpm-lock.yaml', { add: 4210, del: 3900, patch: bigPatch(10) }),
      file('big.txt', { patch: bigPatch(12_340), add: 12_340, del: 0, hunkHashes: ['big'] }),
    ] }));
    await ready();
    expect(await screen.findByTestId('note-binary')).toHaveTextContent(C.binary('24 KB', '31 KB'));
    await screen.findByTestId('note-generated');
    expect(screen.getByTestId('note-large')).toHaveTextContent(C.tooLarge('2.4 MB'));
    expect(screen.getByTestId('note-generated')).toHaveTextContent('Generated · +4,210 −3,900 · Show');
    await waitFor(() => expect(document.querySelector('[data-testid="file-header"][data-path-id="big.txt"]')).not.toBeNull());
  });
  it('a generated file opens on request; an over-limit file shows all lines on request', async () => {
    const { user } = view(reviewHost({ files: [file('yarn.lock', { patch: bigPatch(3), add: 3, del: 0, hunkHashes: ['y1'] })] }));
    await ready();
    expect(screen.queryAllByTestId('diff-row')).toHaveLength(0);
    await user.click(screen.getByTestId('note-generated'));
    expect(screen.getAllByTestId('diff-row')).toHaveLength(3);
  });
  it('the first 500 lines of a file over 5,000 changed lines, then Show all', async () => {
    const { user } = view(reviewHost({ files: [file('big.txt', { patch: bigPatch(6000), add: 6000, del: 0, hunkHashes: ['big'] })] }));
    const body = await screen.findByTestId('diff-body');
    await expandAll(user);
    await waitFor(() => expect(Number(body.dataset.total)).toBeGreaterThan(400));
    expect(Number(body.dataset.total)).toBeLessThan(520);
    Object.defineProperty(body, 'scrollTop', { value: 1_000_000, configurable: true, writable: true });
    fireEvent.scroll(body);
    const more = await screen.findByTestId('note-showall');
    expect(more).toHaveTextContent(C.showAllLines(6000));
    await user.click(more);
    await waitFor(() => expect(Number(screen.getByTestId('diff-body').dataset.total)).toBeGreaterThan(6000));
  });
  it('an unchanged run over 8 lines folds to "n unchanged lines" and opens on click', async () => {
    const ctx = Array.from({ length: 12 }, (_, i) => ` same ${i}`).join('\n');
    const { user } = view(reviewHost({ files: [file('x.ts', { patch: `@@ -1,14 +1,14 @@\n-a\n+b\n${ctx}\n-c\n+d\n`, add: 2, del: 2, hunkHashes: ['x1'] })] }));
    const fold = await screen.findByTestId('fold-row');
    expect(fold).toHaveTextContent(C.unchangedLines(12));
    await user.click(fold);
    expect(screen.queryByTestId('fold-row')).toBeNull();
    expect(screen.getAllByTestId('diff-row')).toHaveLength(16);
  });
  it('a large change opens with its files folded', async () => {
    const files = Array.from({ length: REVIEW.largeFiles + 2 }, (_, i) => file(`f${i}.ts`, { hunkHashes: [`k${i}`] }));
    view(reviewHost({ files }));
    await openList();
    await screen.findAllByTestId('changes-file-row');
    await waitFor(() => expect(screen.queryAllByTestId('diff-row')).toHaveLength(0), { timeout: 15_000 });
    expect(screen.getAllByTestId('file-header')[0]).toHaveAttribute('data-path-id');
  });
});

describe('big diffs stay fast', () => {
  // The 20,000-line diff is parsed in slices handed back to the event loop, and the files fold only once the last slice is in. Every wait in this
  // test (`ready`, `findAllByTestId`, the "all folded" wait inside `expandAll`) used the 1 s default of Testing Library, which a busy CI runner or a
  // second test run exceeds: it failed there and passed on a rerun. The test's own waits are given the same ceiling as its explicit one.
  beforeAll(() => { configure({ asyncUtilTimeout: 40_000 }); });
  afterAll(() => { configure({ asyncUtilTimeout: 1000 }); });
  it('a 20,000-line diff mounts under 200 rows in the list and the body', async () => {
    const files: FileDiff[] = Array.from({ length: 40 }, (_, i) => file(`src/f${i}.ts`, { patch: bigPatch(500), add: 500, del: 0, hunkHashes: [`g${i}`] }));
    const { user } = view(reviewHost({ files }));
    await ready();
    await openList();
    await screen.findAllByTestId('changes-file-row');
    await expandAll(user);
    // parsing is sliced: wait for the last file
    await waitFor(() => expect(Number(screen.getByTestId('diff-body').dataset.total)).toBeGreaterThan(20_000), { timeout: 40_000 });
    const rows = document.querySelectorAll('[data-row]').length;
    const listRows = document.querySelectorAll('[data-testid="changes-file-row"]').length;
    expect(rows).toBeLessThan(200);
    expect(listRows).toBeLessThan(200);
    // No wall-clock assertion here (a slow runner failed it): what is deterministic is that only a window of rows is mounted out of 20,000+.
  }, 60_000);
  it('typing a comment never touches the diff rows', async () => {
    const { user } = view();
    await ready();
    await user.click(screen.getAllByTestId('comment-add')[1]!);
    const box = await screen.findByLabelText(C.commentPlaceholder);
    const rows = screen.getAllByTestId('diff-row');
    const seen: MutationRecord[] = [];
    const mo = new MutationObserver((m) => seen.push(...m));
    for (const r of rows) mo.observe(r, { subtree: true, childList: true, characterData: true, attributes: true });
    await user.type(box, 'twenty characters!!!');
    seen.push(...mo.takeRecords());
    mo.disconnect();
    expect(seen).toHaveLength(0);
  });
});

describe('comment-box and pending-comments', () => {
  const addComment = async (user: ReturnType<typeof view>['user'], n: number | string, text: string) => {
    const target = typeof n === 'number' ? screen.getAllByTestId('comment-add')[n]! : within(screen.getAllByTestId('diff-row').find((r) => r.textContent?.includes(n))!).getByTestId('comment-add');
    await user.click(target);
    const box = await screen.findByLabelText(C.commentPlaceholder);
    await user.type(box, text);
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(screen.queryByTestId('comment-box')).toBeNull());
  };
  it('a click on the + opens a box on that line; ⌘↵ keeps it as a draft with a numbered pin; Esc cancels (and asks only when there is text)', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await user.click(screen.getAllByTestId('comment-add')[2]!);
    const box = await screen.findByLabelText(C.commentPlaceholder);
    expect(box).toHaveAttribute('placeholder', 'Comment for the agent');
    expect(box).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('comment-box')).toBeNull();
    await user.click(screen.getAllByTestId('comment-add')[2]!);
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'Use zip here');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog', { name: C.discardComment })).toBeInTheDocument();
    await user.click(screen.getByTestId('comment-discard'));
    expect(screen.queryByTestId('comment-box')).toBeNull();
    expect(calls(client, 'review.comment')).toHaveLength(0);
    await user.click(screen.getAllByTestId('comment-add')[2]!);
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'Use zip here');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    const pin = await screen.findByTestId('comment-pin');
    expect(pin).toHaveTextContent('1');
    expect(pin).toHaveAttribute('data-state', 'draft');
    expect(calls(client, 'review.comment')[0]!.params).toMatchObject({ sessionId: 's1', op: 'add', comment: { path: 'src/sort.py', side: 'new', line: 2, endLine: 2, lineText: ['new'], text: 'Use zip here' } });
  });
  it('a comment on a removed line is read on the old side', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    const del = screen.getAllByTestId('diff-row').find((r) => r.dataset.kind === 'del')!;
    await user.click(within(del).getByTestId('comment-add'));
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'Keep this');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(calls(client, 'review.comment')).toHaveLength(1));
    expect(calls(client, 'review.comment')[0]!.params).toMatchObject({ comment: { side: 'old', line: 2, endLine: 2, lineText: ['old'] } });
  });
  it('comments are batched: nothing reaches the agent until Send, and the text is exactly the spec\'s', async () => {
    const client = reviewHost({ files: [file('src/sort.py', { patch: '@@ -10,4 +11,4 @@\n a\n-b\n+return all(values[i] <= values[i + 1] for i in range(len(values) - 1))\n c\n' }), file('README.md', { patch: '@@ -1,2 +1,2 @@\n # Title\n-old\n+## Usage\n', hunkHashes: ['r1'] })] });
    const { user } = view(client);
    await ready();
    await addComment(user, 'return all', 'Use zip here; this reads twice.');
    await addComment(user, '## Usage', 'Add one example.');
    expect(await screen.findByTestId('pending-count')).toHaveTextContent('2 comments ready');
    expect(calls(client, 'review.sendComments')).toHaveLength(0);
    expect(calls(client, 'session.send')).toHaveLength(0);
    // the preview is what the agent gets
    await user.click(within(screen.getByTestId('pending-comments')).getByRole('button', { name: 'More ways to send' }));
    await user.click(await screen.findByRole('menuitem', { name: C.whatAgentGets }));
    expect(screen.getByTestId('pending-preview').textContent).toBe([
      'Review comments on your changes (2). Address each one, then reply with what you changed for each number.',
      '',
      '1. src/sort.py, line 12:',
      '   > return all(values[i] <= values[i + 1] for i in range(len(values) - 1))',
      '   Use zip here; this reads twice.',
      '',
      '2. README.md, line 2:',
      '   > ## Usage',
      '   Add one example.',
    ].join('\n'));
    expect(calls(client, 'review.sendComments')).toHaveLength(0);
    await user.click(screen.getByTestId('pending-send'));
    await waitFor(() => expect(calls(client, 'review.sendComments')).toHaveLength(1));
    expect(calls(client, 'review.sendComments')[0]!.params).toEqual({ sessionId: 's1', ids: ['c1', 'c2'] });
    // sent comments stay on the diff as filled pins and the bar goes away
    await waitFor(() => expect(screen.queryByTestId('pending-comments')).toBeNull());
    const pins = screen.getAllByTestId('comment-pin');
    expect(pins.map((p) => p.dataset.state)).toEqual(['sent', 'sent']);
  });
  it('quotes at most 6 lines then "> …", a range says "lines a-b", a removed-line comment says so', () => {
    const quoted = Array.from({ length: 8 }, (_, i) => `row ${i + 1}`);
    const text = C.commentsMessage([{ path: 'a.ts', line: 20, endLine: 27, removed: true, quoted, text: 'Keep these.' }]);
    expect(text).toBe([
      'Review comments on your changes (1). Address each one, then reply with what you changed for each number.', '',
      '1. a.ts, lines 20-27 (removed lines):', ...quoted.slice(0, 6).map((q) => `   > ${q}`), '   > …', '   Keep these.',
    ].join('\n'));
  });
  it('Send now is in the menu; Discard asks once and deletes the drafts', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await addComment(user, 0, 'one');
    await addComment(user, 1, 'two');
    await user.click(screen.getByTestId('pending-discard'));
    expect(calls(client, 'review.comment').filter((c) => (c.params as { op: string }).op === 'delete')).toHaveLength(0);
    await user.click(screen.getByTestId('pending-discard-confirm'));
    await waitFor(() => expect(screen.queryByTestId('pending-comments')).toBeNull());
    expect(calls(client, 'review.comment').filter((c) => (c.params as { op: string }).op === 'delete')).toHaveLength(2);
    expect(calls(client, 'review.sendComments')).toHaveLength(0);
  });
  it('the pin menu resolves a sent comment; resolved comments hide until shown', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await addComment(user, 0, 'first');
    await user.click(screen.getByTestId('pending-send'));
    await waitFor(() => expect(screen.getByTestId('comment-pin')).toHaveAttribute('data-state', 'sent'));
    await user.click(screen.getByTestId('comment-pin'));
    await user.click(await screen.findByRole('button', { name: 'Comment 1 menu' }));
    await user.click(await screen.findByRole('menuitem', { name: C.resolve }));
    await waitFor(() => expect(screen.queryByTestId('comment-pin')).toBeNull());
    expect(calls(client, 'review.sendComments')).toHaveLength(1);
  });
  it('drags down the gutter to comment on a range', async () => {
    const client = reviewHost({ files: [file('a.ts', { patch: '@@ -1,5 +1,5 @@\n l1\n l2\n l3\n l4\n l5\n', add: 0, del: 0 })] });
    const { user } = view(client);
    await ready();
    const adds = screen.getAllByTestId('comment-add');
    fireEvent.pointerDown(adds[0]!, { button: 0 });
    fireEvent.pointerEnter(adds[1]!);
    fireEvent.pointerEnter(adds[2]!);
    fireEvent.pointerUp(adds[2]!);
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'Range');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(calls(client, 'review.comment')).toHaveLength(1));
    expect(calls(client, 'review.comment')[0]!.params).toMatchObject({ comment: { line: 1, endLine: 3, lineText: ['l1', 'l2', 'l3'] } });
  });
  it('switching chats saves the open comment as a draft first; the other chat shows only its own', async () => {
    const client = reviewHost();
    const { user, store } = view(client, reviewState({ two: true }));
    await ready();
    await user.click(screen.getAllByTestId('comment-add')[0]!);
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'work in progress');
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await waitFor(() => expect(calls(client, 'review.comment')).toHaveLength(1));
    expect(calls(client, 'review.comment')[0]!.params).toMatchObject({ sessionId: 's1', op: 'add', comment: { text: 'work in progress' } });
    expect(client.comments.get('s1')).toHaveLength(1);
    await waitFor(() => expect(calls(client, 'session.changes').at(-1)!.params).toMatchObject({ sessionId: 's2' }));
    expect(screen.queryByTestId('comment-box')).toBeNull();
    expect(screen.queryByTestId('comment-pin')).toBeNull();
    expect(screen.queryByTestId('pending-comments')).toBeNull();
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(await screen.findByTestId('comment-pin')).toHaveAttribute('data-state', 'draft');
  });
});

describe('keys', () => {
  const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(el, { key, ...init });
  it('] [ move between pieces, A accepts a piece, shift-A the file, X reverts a piece, C comments the line', async () => {
    const client = reviewHost({ files: [file('src/sort.py', { patch: twoHunks, add: 2, del: 2, hunkHashes: ['h1', 'h2'] }), file('b.ts', { hunkHashes: ['b1'] })] });
    view(client);
    await ready();
    const body = screen.getByTestId('diff-body');
    body.focus();
    press(body, ']');
    expect(document.querySelector('[data-testid="hunk-header"][data-hunk="h1"]')).toHaveAttribute('data-cursor', 'true');
    press(body, ']');
    expect(document.querySelector('[data-testid="hunk-header"][data-hunk="h2"]')).toHaveAttribute('data-cursor', 'true');
    press(body, '[');
    expect(document.querySelector('[data-testid="hunk-header"][data-hunk="h1"]')).toHaveAttribute('data-cursor', 'true');
    press(body, 'a');
    await waitFor(() => expect(calls(client, 'review.accept')).toHaveLength(1));
    expect(calls(client, 'review.accept')[0]!.params).toMatchObject({ hunkHash: 'h1', on: true });
    press(body, 'A', { shiftKey: true });
    await waitFor(() => expect(calls(client, 'review.accept')).toHaveLength(2));
    expect(calls(client, 'review.accept')[1]!.params).toEqual({ sessionId: 's1', path: 'src/sort.py', on: true });
    press(body, '}');
    expect(document.querySelector('[data-testid="file-header"][data-path-id="b.ts"]')).toHaveAttribute('data-cursor', 'true');
    press(body, ']');
    press(body, 'x');
    await waitFor(() => expect(calls(client, 'session.revert')).toHaveLength(1));
    expect(calls(client, 'session.revert')[0]!.params).toMatchObject({ path: 'b.ts', hunk: 0 });
    press(body, 'X', { shiftKey: true });
    await waitFor(() => expect(calls(client, 'session.revert')).toHaveLength(2));
  });
  it('C comments the line the cursor is on (arrows move it line by line)', async () => {
    const client = reviewHost();
    view(client);
    await ready();
    const body = screen.getByTestId('diff-body');
    body.focus();
    press(body, ']');
    press(body, 'ArrowDown');
    press(body, 'ArrowDown');
    expect(screen.getAllByTestId('diff-row')[1]).toHaveAttribute('data-cursor', 'true');
    press(body, 'c');
    expect(await screen.findByLabelText(C.commentPlaceholder)).toBeInTheDocument();
    expect(screen.getByTestId('comment-box')).toHaveTextContent('src/sort.py, line');
  });
  it('a key typed in a text box is never an action (the comment box, any input)', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await user.click(screen.getAllByTestId('comment-add')[0]!);
    const box = await screen.findByLabelText(C.commentPlaceholder);
    await user.type(box, 'axc]X');
    expect(calls(client, 'review.accept')).toHaveLength(0);
    expect(calls(client, 'session.revert')).toHaveLength(0);
    expect((box as HTMLTextAreaElement).value).toBe('axc]X');
    // nothing is bound outside the body either
    fireEvent.keyDown(document.body, { key: 'x' });
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(calls(client, 'session.revert')).toHaveLength(0);
    expect(calls(client, 'review.accept')).toHaveLength(0);
  });
  it('⌘↵ in the body sends the drafts', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    await user.click(screen.getAllByTestId('comment-add')[0]!);
    await user.type(await screen.findByLabelText(C.commentPlaceholder), 'x');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await screen.findByTestId('pending-comments');
    const body = screen.getByTestId('diff-body');
    body.focus();
    press(body, 'Enter', { metaKey: true });
    await waitFor(() => expect(calls(client, 'review.sendComments')).toHaveLength(1));
  });
  it('Space and Enter on a focused button stay the button\'s own', async () => {
    const client = reviewHost();
    const { user } = view(client);
    await ready();
    screen.getByTestId('file-accept').focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls(client, 'review.accept')).toHaveLength(1));
  });
});

describe('opened from elsewhere', () => {
  it('opens on the scope, turn, file and line it was asked for', async () => {
    const client = reviewHost({ files: [file('a.ts'), file('docs/README.md', { patch: '@@ -1,6 +1,6 @@\n a\n b\n c\n d\n e\n f\n', add: 0, del: 0, hunkHashes: ['d1'] })] });
    view(client, { ...reviewState(), diffTarget: { sessionId: 's1', messageId: 'a1', path: 'docs/README.md', line: 4 } } as never);
    await ready();
    await waitFor(() => expect(document.querySelector('[data-testid="file-header"][data-path-id="docs/README.md"]')).toHaveAttribute('data-target', 'true'));
    await waitFor(() => expect(document.querySelector('[data-testid="diff-row"][data-cursor]')).toHaveTextContent('d'));
  });
  it('a target with a scope opens that scope without a turn', async () => {
    const client = reviewHost({ byScope: { commit: result([file('c.ts')], { source: 'git' }) } });
    view(client, { ...reviewState(), diffTarget: { sessionId: 's1', scope: 'commit' } } as never);
    await has('c.ts');
    expect(screen.getByTestId('changes-view')).toHaveAttribute('data-scope', 'commit');
  });
});

describe('a running turn', () => {
  it('says so and refreshes no faster than every 5 seconds', async () => {
    const client = reviewHost();
    view(client, reviewState({ working: true }));
    await ready();
    expect(screen.getByTestId('turn-running')).toHaveTextContent(C.turnRunning);
    expect(REVIEW.refreshMs).toBe(5000);
  });
  it('a running turn with no file changes is one line and does not repeat the steps from the chat', () => {
    view(reviewHost({ files: [] }), {
      ...reviewState({ working: true }),
      messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'go' }] }), makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] })] },
    });
    const live = screen.getByTestId('turn-live');
    expect(live).toHaveTextContent(C.turnLive);
    expect(live).not.toHaveTextContent('Bash');
    expect(live).not.toHaveTextContent('pnpm test');
    expect(live.querySelectorAll('li')).toHaveLength(0);
    expect(screen.queryByText(C.emptyChat)).toBeNull();
    expect(screen.queryByTestId('turn-running')).toBeNull();
  });
  it('the changes overflow is the only one; Expand is the pane header button, not a second menu row here', async () => {
    const { user } = view();
    await ready();
    expect(screen.queryByRole('button', { name: 'Panel menu' })).toBeNull();
    await user.click(within(screen.getByTestId('scope-bar')).getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('menuitem', { name: /Close panel/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Maximize|Expand/ })).toBeNull();
  });
  it('Pop out in the changes menu opens the diff in its own window', async () => {
    const views = { files: <p>files</p>, browser: <p>browser</p>, diff: <ChangesView projectId="p1" />, terminal: <p>terminal</p>, details: <p>details</p> };
    usePaneStore.setState({ byChat: {}, filesViews: { 'chat:s1': 'changes', 'project:p1': 'changes' } });
    const { user } = renderWithIdx(<RightPanel views={views} />, {
      client: reviewHost(),
      state: { ...reviewState(), rightPanel: { open: true, tab: 'files' as const }, projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } },
    });
    await ready();
    await user.click(within(screen.getByTestId('scope-bar')).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Pop out to new window' }));
    expect(getPreloadMock().views.popOut).toHaveBeenCalledWith(expect.objectContaining({ kind: 'diff', projectId: 'p1' }));
  });
});

void smallPatch;

describe('ask the agent about a change', () => {
  it('puts the file in the message box, including a binary file', async () => {
    const { store } = view(reviewHost({ files: [twoChanges()] }));
    await ready();
    fireEvent.click(within(screen.getAllByTestId('file-header')[0]!).getByTestId('ask-agent'));
    expect(store.getState().composerInsert?.text).toContain(PANES_ASK.about);
    expect(store.getState().composerInsert?.text).toContain('src/sort.py');
    fireEvent.click(within(screen.getAllByTestId('hunk-header')[0]!).getByTestId('ask-agent'));
    expect(store.getState().composerInsert?.text).toContain('Change 1 of');
    const binary = view(reviewHost({ files: [file('logo.png', { kind: 'binary', patch: '', add: 0, del: 0 })] }));
    await ready();
    fireEvent.click(within(screen.getAllByTestId('file-header').at(-1)!).getByTestId('ask-agent'));
    expect(binary.store.getState().composerInsert?.text).toContain('logo.png');
    expect(binary.store.getState().composerInsert?.text).toContain(PANES_ASK.about);
  });
});

describe('undo that the host no longer has', () => {
  it('says "Undo no longer available" (not a failure) when the undo copy is gone', async () => {
    const client = reviewHost({ files: [twoChanges()], overrides: { 'session.revertUndo': () => Promise.reject(new RpcError(RpcErrorCode.NotFound, 'Unknown undo: that revert can no longer be undone')) } });
    const { user } = view(client);
    await ready();
    await user.click(screen.getAllByTestId('hunk-revert')[0]!);
    const header = await waitFor(() => { const h = document.querySelector('[data-testid="hunk-header"][data-reverted]')!; expect(h).not.toBeNull(); return h as HTMLElement; });
    await user.click(within(header).getByTestId('hunk-undo-revert'));
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain('Undo no longer available'));
    expect(useToasts.getState().items.some((t) => t.tone === 'error')).toBe(false);
  });
});
