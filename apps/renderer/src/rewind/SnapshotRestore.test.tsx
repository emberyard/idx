import { act, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, SNAPSHOTS } from '#config';
import type { SnapshotPlan } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { RewindPanel } from './RewindPanel';
import { useRewind } from './rewindStore';

const C = SNAPSHOTS.copy;
const row = LABS.features.find((f) => f.id === SNAPSHOTS.labId)!;
const setLab = (state: 'off' | 'limited' | 'on', projects: string[] = []) =>
  act(() => { useLabsStore.setState({ snapshot: { features: [{ ...row, state, projects, cap: null } as never] }, load: 'ready' }); });
const plan = (over: Partial<SnapshotPlan> = {}): SnapshotPlan => ({
  messageId: 'u2', available: true, snapshotAt: 1_700_000_000_000, skipped: [], undo: null,
  files: [{ path: 'notes.md', effect: 'revert', add: 1, del: 1, binary: false, status: 'ready' }, { path: 'new.md', effect: 'remove', add: 0, del: 1, binary: false, status: 'ready' }],
  ...over,
});
const state = (kind: 'gemini' | 'grok' = 'gemini') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: [makeMessage({ id: 'u2', sessionId: 's1', role: 'user', ts: 3, parts: [textPart('write the notes')] })] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const rewindPlan = { messageId: 'u2', prompt: 'write the notes', promptAt: 3, provider: 'gemini' as const, retentionDays: 30, terminalFallback: true,
  code: { available: false, reason: 'x', filesChanged: [], insertions: 0, deletions: 0 }, conversation: { available: false, reason: 'x' } };
function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} className="relative"><RewindPanel sessionId="s1" boundary={ref} /></div>;
}
const handlers = (c: { handlers: unknown }) => c.handlers as Record<string, (p: unknown) => unknown>;
afterEach(() => { act(() => { useRewind.getState().close(); useLabsStore.setState({ snapshot: null, load: 'loading' }); }); });

describe('IDX-684 Undo this turn (Rewind panel)', () => {
  it('Labs Off, or Limited without this project: not shown, never asked', async () => {
    for (const [st, projects] of [['off', ['p1']], ['limited', ['other']]] as const) {
      const { client, unmount } = renderWithIdx(<Harness />, { state: state() });
      setLab(st, [...projects]);
      handlers(client)['session.rewindPlan'] = () => rewindPlan;
      act(() => useRewind.getState().open('s1', 'u2'));
      await screen.findByTestId('rewind-prompt');
      expect(screen.queryByTestId('snapshot-section')).toBeNull();
      expect(client.calls.some((c) => c.method === 'session.snapshotPlan')).toBe(false);
      unmount();
      act(() => useRewind.getState().close());
    }
  });

  it('a Gemini chat (no checkpoints): lists the files, asks once more, puts them back, then offers Undo the undo', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    setLab('limited', ['p1']);
    handlers(client)['session.rewindPlan'] = () => rewindPlan;
    handlers(client)['session.snapshotPlan'] = () => plan();
    handlers(client)['session.snapshotRestore'] = () => ({ messageId: 'u2', files: 2, written: ['notes.md'], deleted: ['new.md'], skipped: [], refused: [], undoId: 'a'.repeat(40) });
    handlers(client)['session.snapshotUndo'] = () => ({ messageId: 'u2', files: 2, written: ['notes.md', 'new.md'], deleted: [], skipped: [], refused: [], undoId: 'b'.repeat(40) });
    act(() => useRewind.getState().open('s1', 'u2'));
    const files = await screen.findByTestId('snapshot-files');
    expect(files).toHaveTextContent('notes.md');
    expect(files).toHaveTextContent(C.effects.remove);
    await user.click(screen.getByTestId('snapshot-restore'));
    expect(client.calls.some((c) => c.method === 'session.snapshotRestore')).toBe(false); // a second press is needed
    expect(screen.getByTestId('snapshot-confirm')).toHaveTextContent(C.confirm(2));
    await user.click(screen.getByTestId('snapshot-confirm'));
    expect(client.calls).toContainEqual({ method: 'session.snapshotRestore', params: { sessionId: 's1', messageId: 'u2', paths: ['notes.md', 'new.md'] } });
    expect(await screen.findByTestId('snapshot-result')).toHaveTextContent(C.restored(2));
    await user.click(screen.getByTestId('snapshot-undo'));
    expect(client.calls).toContainEqual({ method: 'session.snapshotUndo', params: { sessionId: 's1', messageId: 'u2', undoId: 'a'.repeat(40) } });
    expect(await screen.findByText(C.undone)).toBeInTheDocument();
  });

  it('no snapshot before this turn: says so plainly', async () => {
    const { client } = renderWithIdx(<Harness />, { state: state('grok') });
    setLab('on');
    handlers(client)['session.rewindPlan'] = () => ({ ...rewindPlan, provider: 'grok', terminalFallback: false });
    handlers(client)['session.snapshotPlan'] = () => plan({ available: false, reason: C.none, files: [], snapshotAt: null });
    act(() => useRewind.getState().open('s1', 'u2'));
    expect(await screen.findByTestId('snapshot-none')).toHaveTextContent(C.none);
    expect(screen.queryByTestId('snapshot-restore')).toBeNull();
  });

  it('lists every file, names a file changed again and never offers it, and a file can be left out', async () => {
    const files: SnapshotPlan['files'] = [
      { path: 'a.md', effect: 'revert', add: 1, del: 1, binary: false, status: 'ready' },
      { path: 'b.md', effect: 'revert', add: 1, del: 1, binary: false, status: 'changed', changedBy: { kind: 'turn', sessionId: 's1', messageId: 'u3', turn: 3, prompt: 'rewrite b' } },
      { path: 'c.md', effect: 'revert', add: 1, del: 1, binary: false, status: 'changed', changedBy: { kind: 'hand' } },
      ...Array.from({ length: 12 }, (_, i) => ({ path: `many-${i}.md`, effect: 'restore' as const, add: 1, del: 0, binary: false, status: 'ready' as const })),
    ];
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    setLab('on');
    handlers(client)['session.rewindPlan'] = () => rewindPlan;
    handlers(client)['session.snapshotPlan'] = () => plan({ files });
    handlers(client)['session.snapshotFileDiff'] = () => ({ patch: '@@ -1,2 +1,2 @@\n keep\n-after\n+before\n', binary: false, truncated: false });
    handlers(client)['session.snapshotRestore'] = () => ({ messageId: 'u2', files: 1, written: ['a.md'], deleted: [], skipped: [], refused: ['many-3.md'], undoId: 'a'.repeat(40) });
    act(() => useRewind.getState().open('s1', 'u2'));
    await screen.findByTestId('snapshot-files');
    expect(screen.getAllByTestId('snapshot-file')).toHaveLength(15); // every file, not a preview of the first few
    const reasons = screen.getAllByTestId('snapshot-reason').map((e) => e.textContent);
    expect(reasons).toEqual([C.changedByTurn(3, 'rewrite b'), C.changedByHand]);
    expect(screen.getAllByTestId('snapshot-pick')).toHaveLength(13); // the two changed files have no box
    // show one file's changes
    await user.click(screen.getAllByTestId('snapshot-show-diff')[0]!);
    expect(await screen.findByTestId('snapshot-diff')).toHaveTextContent('before');
    expect(client.calls).toContainEqual({ method: 'session.snapshotFileDiff', params: { sessionId: 's1', messageId: 'u2', path: 'a.md' } });
    // leave all but a.md out
    for (const box of screen.getAllByTestId('snapshot-pick').slice(1)) await user.click(box);
    await user.click(screen.getByTestId('snapshot-restore'));
    expect(screen.getByTestId('snapshot-confirm')).toHaveTextContent(C.confirm(1));
    await user.click(screen.getByTestId('snapshot-confirm'));
    expect(client.calls).toContainEqual({ method: 'session.snapshotRestore', params: { sessionId: 's1', messageId: 'u2', paths: ['a.md'] } });
    expect(await screen.findByTestId('snapshot-result')).toHaveTextContent(C.refusedSome(1));
  });

  it('every file changed again: nothing to undo, and it says why', async () => {
    const { client } = renderWithIdx(<Harness />, { state: state() });
    setLab('on');
    handlers(client)['session.rewindPlan'] = () => rewindPlan;
    handlers(client)['session.snapshotPlan'] = () => plan({ files: [{ path: 'a.md', effect: 'revert', add: 1, del: 1, binary: false, status: 'changed', changedBy: { kind: 'hand' } }] });
    act(() => useRewind.getState().open('s1', 'u2'));
    await screen.findByTestId('snapshot-files');
    expect(screen.getByTestId('snapshot-restore')).toBeDisabled();
    expect(screen.getByText(C.refusedAll)).toBeInTheDocument();
  });
});
