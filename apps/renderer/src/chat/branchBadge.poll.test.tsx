import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdxProvider } from '../store/context';
import { createIdxStore } from '../store/store';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { useBranchBadge, useConflictPrompt } from './branchBadge';

const badge = { sessionId: 's1', branch: 'main', worktree: true, dirty: true, ahead: null, behind: null, copy: true };

function Probe() {
  const b = useBranchBadge('s1');
  return <span data-testid="branch">{b?.branch ?? ''}</span>;
}

function Conflicts() {
  return <span data-testid="conflicts">{useConflictPrompt('s1')}</span>;
}

function host(client: FakeHost) {
  return <IdxProvider store={createIdxStore('w1')} client={client}><Probe /></IdxProvider>;
}

afterEach(() => { vi.useRealTimers(); });

describe('branch badge poll', () => {
  it('the last badge unmount stops the poll', async () => {
    vi.useFakeTimers();
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [] }) });
    const view = render(host(client));
    await act(async () => { await Promise.resolve(); });
    const before = client.calls.filter((c) => c.method === 'branch.badges').length;
    expect(before).toBeGreaterThan(0);
    view.unmount();
    await act(async () => { vi.advanceTimersByTime(WORKTREE_TASK.cacheMs * 3); });
    expect(client.calls.filter((c) => c.method === 'branch.badges').length).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('later polls use the host client that is mounted now', async () => {
    vi.useFakeTimers();
    const row = { sessionId: 's1', branch: 'main', worktree: false, dirty: false, ahead: null, behind: null, copy: false };
    const first = createFakeHost({ 'branch.badges': () => ({ badges: [row] }) });
    const next = createFakeHost({ 'branch.badges': () => ({ badges: [{ ...row, branch: 'dev' }] }) });
    const store = createIdxStore('w1');
    const view = render(<IdxProvider store={store} client={first}><Probe /></IdxProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(first.calls.some((c) => c.method === 'branch.badges')).toBe(true);
    const seen = first.calls.length;
    view.rerender(<IdxProvider store={store} client={next}><Probe /></IdxProvider>);
    await act(async () => { vi.advanceTimersByTime(WORKTREE_TASK.cacheMs); await Promise.resolve(); await Promise.resolve(); });
    expect(next.calls.some((c) => c.method === 'branch.badges')).toBe(true);
    expect(first.calls.length).toBe(seen);
    view.unmount();
  });

  it('a slower conflict read cannot clear a newer one', async () => {
    vi.useFakeTimers();
    const pending: Array<(v: { files: { path: string; markers: number }[]; prompt: string }) => void> = [];
    const client = createFakeHost({
      'branch.badges': () => ({ badges: [badge] }),
      'worktree.conflicts': () => new Promise((resolve) => { pending.push(resolve); }),
    });
    const store = createIdxStore('w1');
    render(<IdxProvider store={store} client={client}><Conflicts /></IdxProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(pending.length).toBeGreaterThanOrEqual(1);
    await act(async () => { vi.advanceTimersByTime(WORKTREE_TASK.cacheMs); await Promise.resolve(); });
    expect(pending.length).toBeGreaterThanOrEqual(2);
    const prompt = 'These files have merge conflicts:\n\n- a.ts';
    await act(async () => { pending[1]!({ files: [{ path: 'a.ts', markers: 1 }], prompt }); await Promise.resolve(); });
    expect(screen.getByTestId('conflicts').textContent).toContain('a.ts');
    await act(async () => { pending[0]!({ files: [], prompt: '' }); await Promise.resolve(); });
    expect(screen.getByTestId('conflicts').textContent).toContain('a.ts');
  });
});
