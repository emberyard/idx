import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareLane, CompareRun } from '../host/rpc';
import { LaneColumn } from './CompareDialog';

const C = TRY_N_WAYS.copy;
const lane = (over: Partial<CompareLane> = {}): CompareLane => ({
  n: 1, sessionId: 's1', title: 'Try 1/3', kind: 'claude', model: null, worktree: '/w/1', branch: 'idx/try-aaaaaa-1', port: 4100, state: 'active', status: 'done', answer: 'Done: added the flag.',
  diff: { files: 2, added: 10, removed: 3, deleted: 0, paths: ['a.ts', 'b.ts'] }, tests: { state: 'none', exitCode: null, tail: '', ms: null }, installError: null, ms: 65_000, costUsd: null, outTokens: null, risks: [], ...over,
});
const run = (over: Partial<CompareRun> = {}): CompareRun => ({ id: 'r1', projectId: 'p', mode: 'code', task: 't', baseSha: 'abc1234', createdAt: 1, testCommand: 'npm test', keptLane: null, lanes: [lane()], agree: [], differ: [], ...over });
const ops = { onKeep: vi.fn(), onDiscard: vi.fn(), onTests: vi.fn(), onOpen: vi.fn(), busy: false };

describe('Try it N ways: a run column (IDX-597)', () => {
  it('shows figures, says Not reported for an unknown cost (never $0), and the answer verbatim', () => {
    render(<LaneColumn run={run()} lane={lane()} {...ops} />);
    expect(document.querySelector('[data-lane-cost]')!.textContent).toBe(C.notReported);
    expect(document.querySelector('[data-lane-time]')!.textContent).toBe('1m 5s');
    expect(document.querySelector('[data-lane-diff]')!.textContent).toBe(C.filesChanged(2, 10, 3));
    expect(document.querySelector('[data-lane-risks]')!.textContent).toBe(TRY_N_WAYS.risk_copy.none);
    expect(document.querySelector('[data-lane-answer]')!.textContent).toBe('Done: added the flag.');
  });

  it('an unmeasured diff reads Not reported, not "No changes"', () => {
    render(<LaneColumn run={run()} lane={lane({ diff: null })} {...ops} />);
    expect(document.querySelector('[data-lane-diff]')!.textContent).toBe(C.notReported);
  });

  it('Pick, Discard and Run tests call back; research mode offers no copy actions', () => {
    const o = { onKeep: vi.fn(), onPick: vi.fn(), onDiscard: vi.fn(), onTests: vi.fn(), onOpen: vi.fn(), busy: false };
    const { unmount } = render(<LaneColumn run={run()} lane={lane()} {...o} />);
    fireEvent.click(screen.getByText(C.pick)); fireEvent.click(screen.getByText(C.discard)); fireEvent.click(screen.getByText(C.runTests));
    expect([o.onPick, o.onDiscard, o.onTests].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    unmount();
    render(<LaneColumn run={run({ mode: 'research' })} lane={lane({ worktree: null, branch: null, port: null, diff: null })} {...o} />);
    expect(screen.queryByText(C.discard)).toBeNull();
    expect(screen.queryByText(C.runTests)).toBeNull();
    expect(screen.getByText(C.pick)).toBeTruthy();
  });

  it('the kept run cannot be discarded and cannot be picked again', () => {
    render(<LaneColumn run={run({ keptLane: 1 })} lane={lane({ state: 'kept' })} {...ops} />);
    expect(screen.queryByText(C.discard)).toBeNull();
    expect(screen.queryByText(C.keep)).toBeNull();
    expect(screen.queryByText(C.pick)).toBeNull();
    expect(screen.getByText(C.kept)).toBeTruthy();
  });

  it('shows the summary and the diff size, a queued lane, and a preview', () => {
    const onPreview = vi.fn();
    const onStop = vi.fn();
    render(<LaneColumn run={run({ devCommand: 'pnpm run dev' })} lane={lane({ summary: 'Added the flag.', previewUrl: 'http://127.0.0.1:4100', queued: true })} {...ops} onPreview={onPreview} onStop={onStop} onSteer={() => undefined} />);
    expect(document.querySelector('[data-lane-summary]')!.textContent).toBe('Added the flag.');
    expect(document.querySelector('[data-lane-diff-size]')!.textContent).toBe(C.diffSize(10, 3));
    expect(document.querySelector('[data-lane-status]')!.textContent).toBe(C.queued);
    expect(document.querySelector('[data-lane-cost]')!.textContent).toBe(C.notReported);
    fireEvent.click(screen.getByText(C.preview));
    expect(onPreview).toHaveBeenCalledWith('http://127.0.0.1:4100');
    fireEvent.click(screen.getByText(C.stopLane));
    expect(onStop).toHaveBeenCalledOnce();
  });
});
