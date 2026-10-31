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
  files: [{ path: 'notes.md', effect: 'revert', add: 1, del: 1, binary: false }, { path: 'new.md', effect: 'remove', add: 0, del: 1, binary: false }],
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

describe('ticket 625 Restore files to before this turn (Rewind panel)', () => {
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

  it('a Gemini chat (no checkpoints): lists the files, asks once more, restores, then offers Undo', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    setLab('limited', ['p1']);
    handlers(client)['session.rewindPlan'] = () => rewindPlan;
    handlers(client)['session.snapshotPlan'] = () => plan();
    handlers(client)['session.snapshotRestore'] = () => ({ messageId: 'u2', files: 2, written: ['notes.md'], deleted: ['new.md'], skipped: [], undoId: 'a'.repeat(40) });
    handlers(client)['session.snapshotUndo'] = () => ({ messageId: 'u2', files: 2, written: ['notes.md', 'new.md'], deleted: [], skipped: [], undoId: 'b'.repeat(40) });
    act(() => useRewind.getState().open('s1', 'u2'));
    const files = await screen.findByTestId('snapshot-files');
    expect(files).toHaveTextContent('notes.md');
    expect(files).toHaveTextContent(C.effects.remove);
    await user.click(screen.getByTestId('snapshot-restore'));
    expect(client.calls.some((c) => c.method === 'session.snapshotRestore')).toBe(false); // a second press is needed
    expect(screen.getByTestId('snapshot-confirm')).toHaveTextContent(C.confirm(2));
    await user.click(screen.getByTestId('snapshot-confirm'));
    expect(client.calls).toContainEqual({ method: 'session.snapshotRestore', params: { sessionId: 's1', messageId: 'u2' } });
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
});
