import { fireEvent, render, screen, within } from '@testing-library/react';
import { size } from '@idx/tokens';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareLane, CompareRun } from '../host/rpc';
import { makeProfile } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CompareDialogHost, LaneColumn, openCompare } from './CompareDialog';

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

const BANNED = /Try N ways|worktree|\bquota\b|Account default|\(claude\)|\(gemini\)|\(cursor\)|\bbranch\b|\bgit\b|\bcommits?\b/i;

afterEach(() => {
  if (document.querySelector('[role="dialog"]')) fireEvent.keyDown(window, { key: 'Escape' });
});

function host(copies: boolean, profiles = [makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' })]) {
  const client = createFakeHost({ 'compare.canCopy': async () => ({ copies }) });
  const view = renderWithIdx(<CompareDialogHost />, { client, state: { profiles } });
  openCompare('p1', copies ? 'Add a flag' : '');
  return { ...view, client };
}

describe('Try several ways dialog', () => {
  it('fits its content in the small dialog, with the footer last', async () => {
    host(true);
    const dialog = await screen.findByRole('dialog', { name: C.title });
    expect(dialog).toHaveAttribute('data-size', 'md');
    expect(dialog.className).toContain('max-w-dialog');
    expect(dialog.className).not.toContain('h-settings-dialog');
    expect(Number.parseInt(size.dialog, 10)).toBeLessThanOrEqual(560);
    const footer = dialog.querySelector('[data-dialog-footer]');
    expect(footer).not.toBeNull();
    expect(footer!.nextElementSibling).toBeNull();
    expect(dialog.querySelector('[data-compare-list]')).toBeNull();
    expect(await screen.findByText(C.copiesLine)).toBeInTheDocument();
    expect(screen.getByText(C.usage(3))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: C.start(3) })).toBeEnabled();
    expect(screen.queryByRole('textbox', { name: C.setupLabel })).toBeNull();
    expect(dialog.textContent ?? '').not.toMatch(BANNED);
  });

  it('a project that cannot be copied says each agent answers on its own', async () => {
    host(false);
    expect(await screen.findByText(C.answersLine)).toBeInTheDocument();
    expect(screen.queryByText(C.copiesLine)).toBeNull();
    const task = screen.getByPlaceholderText(C.taskPlaceholder);
    expect(task).toHaveValue('');
    expect(task).toHaveAttribute('rows', '3');
    expect(screen.getByRole('button', { name: C.start(3) })).toBeDisabled();
  });

  it('Options stays closed until opened, and holds the two optional commands', async () => {
    const { user } = host(true);
    await screen.findByRole('dialog', { name: C.title });
    expect(screen.queryByRole('textbox', { name: C.setupLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: C.options }));
    expect(await screen.findByRole('textbox', { name: C.setupLabel })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: C.checkLabel })).toBeInTheDocument();
    expect(screen.getByText(C.setupHint)).toBeInTheDocument();
    expect(screen.getByText(C.checkHint)).toBeInTheDocument();
  });

  it('shows three different agents, and stays between 2 and 6', async () => {
    const { user } = host(true, [
      makeProfile({ id: 'c', label: 'Personal', provider: 'claude' }),
      makeProfile({ id: 'g', label: 'Work', provider: 'gemini' }),
      makeProfile({ id: 'u', label: 'Desk', provider: 'cursor' }),
    ]);
    const dialog = await screen.findByRole('dialog', { name: C.title });
    const chips = within(dialog).getAllByRole('button', { name: /^Model:/ });
    expect(chips.map((b) => b.getAttribute('aria-label'))).toEqual(['Model: Claude', 'Model: Gemini', 'Model: Cursor']);
    expect(screen.getAllByRole('button', { name: C.removeRun })).toHaveLength(3);
    await user.click(screen.getAllByRole('button', { name: C.removeRun })[0]!);
    expect(screen.queryByRole('button', { name: C.removeRun })).toBeNull();
    expect(screen.getByRole('button', { name: C.start(2) })).toBeInTheDocument();
    expect(screen.getByText(C.usage(2))).toBeInTheDocument();
    for (let n = 2; n < 6; n++) await user.click(screen.getByRole('button', { name: C.addAnother }));
    expect(screen.queryByRole('button', { name: C.addAnother })).toBeNull();
    expect(screen.getByRole('button', { name: C.start(6) })).toBeInTheDocument();
    expect(screen.getByText(C.usage(6))).toBeInTheDocument();
    expect((dialog.textContent ?? '')).not.toMatch(/\(claude\)|\(gemini\)|\(cursor\)|Account default|Run 1/);
  });

  it('a failed start is written in the dialog, and the dialog stays usable', async () => {
    const { user, client } = host(true);
    client.handlers['compare.start'] = () => { throw new Error('This git project has no commits yet, so there is nothing to copy.'); };
    await user.click(await screen.findByRole('button', { name: C.start(3) }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-compare-error');
    expect(alert).toHaveTextContent(C.startFailed);
    expect(alert.textContent ?? '').not.toMatch(/\bgit\b|\bcommits?\b/i);
    expect(screen.getByRole('dialog', { name: C.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: C.cancel })).toBeEnabled();
    const task = screen.getByRole('textbox', { name: C.taskLabel });
    await user.type(task, '!');
    expect(task).toHaveValue('Add a flag!');
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  it('a start failure that is already plain words is shown as it is', async () => {
    const { user, client } = host(true);
    client.handlers['compare.start'] = () => { throw new Error('boom'); };
    await user.click(await screen.findByRole('button', { name: C.start(3) }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a successful start closes the dialog and opens Agents', async () => {
    const { user, client, store } = host(true);
    client.handlers['compare.start'] = async () => ({ id: 'r1' }) as CompareRun;
    await screen.findByRole('dialog', { name: C.title });
    await user.click(screen.getByRole('button', { name: C.options }));
    await user.type(screen.getByRole('textbox', { name: C.setupLabel }), 'pnpm install');
    await user.type(screen.getByRole('textbox', { name: C.checkLabel }), 'pnpm test');
    await user.click(screen.getByRole('button', { name: C.start(3) }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'agents' });
    const call = client.calls.find((c) => c.method === 'compare.start');
    expect(call?.params).toMatchObject({
      projectId: 'p1', task: 'Add a flag', mode: 'code',
      lanes: [{ profileId: 'personal' }, { profileId: 'personal' }, { profileId: 'personal' }],
      installCommand: 'pnpm install', testCommand: 'pnpm test',
    });
  });
});
