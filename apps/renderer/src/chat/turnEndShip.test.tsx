import { REVIEW } from '@idx/protocol/config-review';
import { CHANGED_FILES, SNAPSHOTS } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotPlan } from '../host/rpc';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { check, gitClean, gitCommitted, gitPushed, nine, notRepo, prOpen, review } from '../test/shipFixtures';
import { getShipUi, resetShipStore, setCommitted } from '../ship/shipStore';
import { useLabsStore } from '../store/labs';
import { TurnEndCard } from './TurnEndCard';

vi.mock('../host/preload', () => ({ preload: () => ({ openExternal: vi.fn() }) }));
const state = (mode: 'ask' | 'bypass' = 'ask', status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/proj' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, permissionMode: mode }) },
});
const files = [{ path: '/proj/src/sort.py', add: 18, del: 2 }, { path: '/proj/README.md', add: 3, del: 0 }, { path: '/proj/tests/t.py', add: 5, del: 1 }];

beforeEach(() => { useLabsStore.setState({ snapshot: { features: [{ id: SNAPSHOTS.labId, state: 'on', projects: [], retired: false } as never] }, load: 'ready' }); });
afterEach(() => { resetShipStore(); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

type H = Parameters<typeof createFakeHost>[0];
function mount(h: H = {}, props: Partial<React.ComponentProps<typeof TurnEndCard>> = {}, st = state()) {
  const client = createFakeHost({ 'git.status': () => gitClean, 'pr.checks': () => null, 'pr.status': () => null, 'review.get': () => review(), ...h });
  const r = renderWithIdx(<TurnEndCard sessionId="s1" messageId="m1" files={files} diffAvailable latest {...props} />, { client, state: st });
  return { ...r, client };
}
const ship = async (): Promise<HTMLElement> => screen.findByTestId('turn-end-ship');
const calls = (c: FakeHost, m: string): unknown[] => c.calls.filter((x) => x.method === m).map((x) => x.params);

describe('turn-end card: every state (spec 2)', () => {
  it('one file: the reply total is in the header once, and the row repeats no second number', () => {
    mount({}, { files: [{ path: '/proj/src/sort.py', add: 12, del: 3 }] });
    const card = screen.getByTestId('turn-end-card');
    expect(card.textContent!.split(CHANGED_FILES.thisTurn).length - 1).toBe(1);
    expect(card.querySelectorAll('[data-testid="diff-counts"]')).toHaveLength(1);
    expect(card.querySelector('[data-changed-file] [data-testid="diff-counts"]')).toBeNull();
  });
  it('changed: "3 files changed +a −b", rows, Review rightmost with Undo left of it, "Uncommitted on <branch>" and [Commit…]', async () => {
    mount();
    const card = screen.getByTestId('turn-end-card');
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('3 files changed');
    expect(card).toHaveTextContent('+26');
    expect(card).toHaveTextContent('−3');
    // "this reply" is printed once, in the header; the rows carry plain counts under it.
    expect(card.textContent!.split(CHANGED_FILES.thisTurn).length - 1).toBe(1);
    expect(card.querySelectorAll('[data-changed-file] [data-testid="diff-counts"]')).toHaveLength(3);
    expect(card.querySelectorAll('[data-changed-file]')).toHaveLength(3);
    const row = await ship();
    expect(card).toHaveAttribute('data-state', 'changed');
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('Uncommitted on idx/abc123def456');
    expect(within(row).getByTestId('ship-action-commit')).toHaveTextContent('Commit…');
  });

  it('Review is the rightmost head button and Undo is left of it in DOM order, in every state', async () => {
    const order = (): string[] => [...screen.getByTestId('turn-end-actions').querySelectorAll('button')].map((b) => b.getAttribute('data-slot') ?? '');
    const { unmount } = mount();
    expect(order()).toEqual(['undo', 'review']);
    unmount();
    mount({}, { files: [{ path: '/proj/a.ts', add: 1, del: 0 }], diffAvailable: false });
    expect(order()).toEqual(['undo', 'review']);
  });

  it('R2-35: a zero side is not drawn ("+3", never "+3 −0"), signed counts use U+2212, and the first action is "Discard changes"', async () => {
    mount();
    await ship();
    const card = screen.getByTestId('turn-end-card');
    const rows = [...card.querySelectorAll('[data-changed-file]')];
    expect(rows.find((r) => r.getAttribute('data-changed-file') === 'README.md')).toHaveTextContent(/\+3$/);
    expect(card.querySelector('[data-changed-file="README.md"] .text-diff-del')).toBeNull();
    expect(card.querySelector('[data-changed-file="src/sort.py"]')).toHaveTextContent('−2');
    expect(screen.getByTestId('turn-end-undo')).toHaveTextContent('Discard changes');
  });
  it('R2 lift 10: a zero side is not printed (no "−0"), and only one Undo shows once the reply is committed', async () => {
    mount({}, { files: [{ path: '/proj/a.ts', add: 4, del: 0 }] });
    const card = screen.getByTestId('turn-end-card');
    expect(card).toHaveTextContent('+4');
    expect(card.textContent).not.toMatch(/−0/);
    expect(screen.getByTestId('turn-end-undo')).toBeInTheDocument();
  });

  it('large: more than 20 files adds "Large change" and opens folded', () => {
    const many = Array.from({ length: 24 }, (_, i) => ({ path: `/proj/src/f${i}.ts`, add: 1, del: 0 }));
    mount({}, { files: many });
    expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-head', 'large');
    expect(screen.getByTestId('turn-end-large')).toHaveTextContent('Large change');
    expect(document.querySelectorAll('[data-changed-file]')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Show 24 more files/ })).toBeInTheDocument();
  });

  it('large by lines: over 1,500 changed lines', () => {
    mount({}, { files: [{ path: '/proj/big.ts', add: 1400, del: 200 }] });
    expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-head', 'large');
  });

  it('partly reverted: "n files changed · 1 reverted", the row muted with the word Reverted', () => {
    mount({}, { files: [{ path: '/proj/src/sort.py', add: 18, del: 2, reverted: true }, { path: '/proj/README.md', add: 3, del: 0 }] });
    expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-head', 'partly-reverted');
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('2 files changed · 1 reverted');
    expect(screen.getByTestId('card-file-reverted')).toHaveTextContent('Reverted');
  });

  it('unknown edits: says the agent did not report them and offers Show uncommitted changes (no Undo)', () => {
    mount({}, { files: [], unknownEdits: true, diffAvailable: false });
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('This agent did not report file edits');
    expect(screen.getByTestId('turn-end-review')).toHaveTextContent('Show uncommitted changes');
    expect(screen.queryByTestId('turn-end-undo')).toBeNull();
  });

  it('no files and nothing unknown: no card at all', () => {
    mount({}, { files: [] });
    expect(screen.queryByTestId('turn-end-card')).toBeNull();
  });

  it('committed: "Committed a1b2c3d on <branch> · Undo commit" and [Push and open PR…]', async () => {
    mount({ 'git.status': () => gitCommitted });
    const row = await ship();
    expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'committed');
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('Committed a1b2c3d on idx/abc123def456');
    expect(within(row).getByTestId('undo-commit')).toHaveTextContent('Undo commit');
    expect(within(row).getByTestId('ship-action-push-pr')).toHaveTextContent('Push and open PR…');
  });

  it('IDX-1183: once the reply is committed there is exactly one Undo (Undo commit); the head\'s discard button is gone', async () => {
    mount({ 'git.status': () => gitCommitted }, { files: [{ path: '/proj/a.ts', add: 4, del: 1 }] });
    await ship();
    const card = screen.getByTestId('turn-end-card');
    expect(card).toHaveAttribute('data-state', 'committed');
    expect(within(card).getAllByRole('button', { name: /undo/i })).toHaveLength(1);
    expect(within(card).getByTestId('undo-commit')).toBeInTheDocument();
    expect(screen.queryByTestId('turn-end-undo')).toBeNull();
  });

  it('pushed, no PR: "Pushed to origin/<branch>" and [Open pull request…]', async () => {
    mount({ 'git.status': () => gitPushed });
    const row = await ship();
    expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pushed');
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('Pushed to origin/feat/ABC-12-x');
    expect(within(row).getByTestId('ship-action-open-pr-sheet')).toHaveTextContent('Open pull request…');
  });

  it('PR, checks pending: "PR #894 · Checks running 3 of 9" with a ring glyph and [Open PR]', async () => {
    mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('pending'), checks: nine([], 6) }) });
    const row = await ship();
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pr-pending'));
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('PR #894 · Checks running 3 of 9');
    expect(within(row).getByTestId('check-glyph')).toHaveAttribute('data-glyph', 'pending');
    expect(within(row).getByTestId('ship-action-open-pr')).toHaveTextContent('Open PR');
  });

  it('PR, passing: "PR #894 · Checks passed" with a tick', async () => {
    mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('passing'), checks: nine([]) }) });
    const row = await ship();
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pr-passing'));
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('PR #894 · Checks passed');
    expect(within(row).getByTestId('check-glyph')).toHaveAttribute('data-glyph', 'pass');
  });

  it('PR, failing: names the failing checks with a cross and the word "failing"; Send failure to agent rightmost, Re-run failed left of it', async () => {
    mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: nine(['build', 'lint']) }) });
    const row = await ship();
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pr-failing'));
    expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent('PR #894 · 2 checks failing: build, lint');
    expect(within(row).getByTestId('check-glyph')).toHaveAttribute('data-glyph', 'fail');
    const slot = [...row.querySelectorAll('button')].map((b) => b.textContent);
    expect(slot.slice(-2)).toEqual(['Re-run failed checks', 'Send failure to agent']);
  });

  it('PR merged and closed: the words, and no action', async () => {
    for (const [st, words] of [['MERGED', 'PR #894 merged'], ['CLOSED', 'PR #894 closed']] as const) {
      const { unmount } = mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: { ...prOpen('passing'), state: st }, checks: [] }) });
      const row = await ship();
      await waitFor(() => expect(within(row).getByTestId('turn-end-ship-text')).toHaveTextContent(words));
      expect(row.querySelector('[data-ship-action]')).toBeNull();
      unmount(); resetShipStore();
    }
  });

  it('not a git folder: the files, no ship row', async () => {
    const { client } = mount({ 'git.status': () => notRepo });
    await waitFor(() => expect(calls(client, 'git.status').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('turn-end-ship')).toBeNull();
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('3 files changed');
  });

  it('only the newest card shows the ship row and it calls nothing for an older one', async () => {
    const { client } = mount({}, { latest: false });
    expect(screen.queryByTestId('turn-end-ship')).toBeNull();
    expect(client.calls.filter((c) => ['git.status', 'pr.checks', 'review.get'].includes(c.method as string))).toEqual([]);
  });

  it('never claims a number it was not given: no status letter without a status, no counts without a checks list', async () => {
    mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: [] }) });
    const row = await ship();
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pr-failing'));
    expect(within(row).getByTestId('turn-end-ship-text').textContent).toBe('PR #894 · Checks failing'); // no "n of 9", no names
    for (const s of screen.getAllByTestId('card-file-status')) expect(s.textContent).toBe('');
  });

  it('a failing check does not count as Needs you: the card draws no amber and sets no attention', async () => {
    mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: nine(['build']) }) });
    await ship();
    expect(screen.getByTestId('turn-end-card').outerHTML).not.toMatch(/attn/);
  });
});

describe('writes need a press (mock client counts)', () => {
  const WRITES = ['git.commit', 'git.undoCommit', 'git.renameBranch', 'pr.create', 'pr.rerunFailed', 'pr.sendFailure', 'pr.shipHold', 'session.snapshotRestore', 'session.snapshotUndo', 'review.accept'];
  it('rendering every state, opening the card and Review call no write', async () => {
    const { client, user } = mount({ 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: nine(['build']) }), 'session.snapshotPlan': () => ({ messageId: 'm1', available: true, snapshotAt: 1, files: [], skipped: [], undo: null }) });
    await ship();
    await user.click(screen.getByTestId('turn-end-review'));
    await user.click(screen.getByTestId('turn-end-undo'));
    expect(client.calls.filter((c) => WRITES.includes(c.method as string))).toEqual([]);
  });
});

describe('Undo a commit, truthfully', () => {
  it('Undo commit asks the host with the sha; the card then reads git again and no longer says committed', async () => {
    let st = gitCommitted;
    const undo = vi.fn(() => { st = { ...gitClean, dirty: 3 }; return {}; });
    const { client, user } = mount({ 'git.status': () => st, 'git.undoCommit': undo });
    await user.click(await screen.findByTestId('undo-commit'));
    expect(undo).toHaveBeenCalledWith({ sessionId: 's1', sha: 'a1b2c3d4e5f6' });
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'changed'));
    expect(screen.getByTestId('turn-end-ship-text')).toHaveTextContent('Uncommitted on');
    expect(screen.getByTestId('turn-end-ship-text')).not.toHaveTextContent('Committed');
    expect(calls(client, 'git.undoCommit')).toHaveLength(1);
  });

  it('when the host refuses (the commit was pushed), the card re-reads git and says what git says, not "undone"', async () => {
    let st = gitCommitted;
    const undo = vi.fn(() => { st = gitPushed; throw new Error('Already pushed'); });
    const { user } = mount({ 'git.status': () => st, 'git.undoCommit': undo });
    await user.click(await screen.findByTestId('undo-commit'));
    await waitFor(() => expect(screen.getByTestId('turn-end-ship-text')).toHaveTextContent('Pushed to origin/feat/ABC-12-x'));
    expect(screen.getByTestId('turn-end-ship-text')).not.toHaveTextContent('Uncommitted');
  });

  it('no commit it cannot account for: a clean folder with no new commit shows no "committed"', async () => {
    mount({ 'git.status': () => ({ ...gitClean, dirty: 0 }) });
    await waitFor(() => expect(screen.queryByTestId('turn-end-ship')).toBeNull());
  });
});

describe('Undo this reply (Medium)', () => {
  const plan: SnapshotPlan = { messageId: 'm1', available: true, snapshotAt: 1, skipped: [], undo: null, files: [
    { path: '/proj/src/sort.py', effect: 'revert', add: 18, del: 2, binary: false, status: 'ready' }, { path: '/proj/README.md', effect: 'revert', add: 3, del: 0, binary: false, status: 'changed', changedBy: { kind: 'hand' } },
  ] };
  it('is disabled with the existing words while the chat works', () => {
    mount({}, {}, state('ask', 'working'));
    expect(screen.getByTestId('turn-end-undo')).toBeDisabled();
    expect(screen.getByTestId('turn-end-undo')).toHaveAttribute('aria-description', SNAPSHOTS.copy.working);
    expect(screen.getByTestId('turn-end-undo')).not.toHaveAttribute('title');
  });
  it('shows the plan, needs two presses, puts back only the ready files, and the card says Undone with "Undo the undo"', async () => {
    const restore = vi.fn(() => ({ messageId: 'm1', files: 1, written: [], deleted: [], skipped: [], refused: [], undoId: 'a'.repeat(40) }));
    const { user, client } = mount({ 'session.snapshotPlan': () => plan, 'session.snapshotRestore': restore });
    await user.click(screen.getByTestId('turn-end-undo'));
    expect(await screen.findByTestId('ship-confirm')).toHaveAttribute('data-risk', 'medium');
    expect(screen.getAllByTestId('undo-file')).toHaveLength(2);
    expect(screen.getByTestId('undo-reason')).toHaveTextContent('Changed again since, by hand or by another tool');
    await user.click(screen.getByTestId('approval-allow'));
    expect(restore).not.toHaveBeenCalled();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    await user.click(screen.getByTestId('approval-allow'));
    expect(restore).toHaveBeenCalledWith({ sessionId: 's1', messageId: 'm1', paths: ['/proj/src/sort.py'] });
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-head', 'undone'));
    expect(screen.getByTestId('turn-end-head')).toHaveTextContent('Undone · 1 file put back');
    expect(screen.getByTestId('turn-end-review')).toHaveTextContent('Undo the undo');
    expect(calls(client, 'session.snapshotRestore')).toHaveLength(1);
  });
});

describe('failing checks come back into the chat (spec 6)', () => {
  const failing = { 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: nine(['build', 'lint']) }) };
  it('Send failure to agent is one press the first and second time, and sends nothing before it', async () => {
    const send = vi.fn(() => ({ messageId: 'u9' }));
    const { user, client } = mount({ ...failing, 'pr.sendFailure': send, 'review.get': () => review({ fixSends: 1 }) });
    await user.click(await screen.findByTestId('ship-action-send-failure'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(calls(client, 'pr.sendFailure')).toEqual([{ sessionId: 's1' }]);
    await waitFor(() => expect(screen.getByTestId('fix-sent')).toHaveTextContent(/Fix sent just now( · try \d+)? · waiting for the agent/));
    expect(screen.getByTestId('fix-sent')).toHaveTextContent('waiting for the agent');
  });

  it('the loop guard: from the third send the owner is asked first (Medium), with the report folded open and the count in words', async () => {
    const send = vi.fn(() => ({ messageId: 'u9' }));
    const { user } = mount({ ...failing, 'pr.sendFailure': send, 'review.get': () => review({ fixSends: 2 }), 'pr.failureReport': () => ({ text: 'The pull request checks failed. PR #894 …', failing: 2 }) });
    await waitFor(() => expect(screen.getByTestId('turn-end-card')).toHaveAttribute('data-state', 'pr-failing'));
    await waitFor(() => expect(screen.getByTestId('ship-action-send-failure')).toBeInTheDocument());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await user.click(screen.getByTestId('ship-action-send-failure'));
    expect(send).not.toHaveBeenCalled();
    const confirm = await screen.findByTestId('ship-confirm');
    expect(confirm).toHaveAttribute('data-risk', 'medium');
    expect(confirm).toHaveTextContent(REVIEW.copy.thirdSend(2));
    await user.click(within(confirm).getByTestId('approval-allow'));
    expect(send).not.toHaveBeenCalled();
    expect(await screen.findByTestId('report-text')).toHaveTextContent('The pull request checks failed.');
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    await user.click(within(screen.getByTestId('ship-confirm')).getByTestId('approval-allow'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ sessionId: 's1', confirmThird: true }); // only after the owner's confirm
  });

  it('"What the agent gets" is one fold away and reads the host only when opened', async () => {
    const report = vi.fn(() => ({ text: 'exact text', failing: 2 }));
    const { client, user } = mount({ ...failing, 'pr.failureReport': report });
    await waitFor(() => expect(screen.getByTestId('report-lazy')).toBeInTheDocument());
    expect(report).not.toHaveBeenCalled();
    await user.click(within(screen.getByTestId('report-lazy')).getByRole('button', { name: /what the agent gets/i }));
    expect(await screen.findByTestId('report-text')).toHaveTextContent('exact text');
    expect(calls(client, 'pr.failureReport')).toHaveLength(1);
  });

  it('Re-run failed is Medium: shows gh run rerun <id> --failed and the Actions minutes line, then needs a second press', async () => {
    const rerun = vi.fn(() => ({}));
    const { user } = mount({ ...failing, 'pr.rerunFailed': rerun });
    await user.click(await screen.findByTestId('ship-rerun'));
    const confirm = await screen.findByTestId('ship-confirm');
    expect(confirm).toHaveAttribute('data-risk', 'medium');
    expect(confirm).toHaveTextContent('This uses GitHub Actions minutes');
    await user.click(within(confirm).getByTestId('approval-allow'));
    expect(rerun).not.toHaveBeenCalled();
    expect(screen.getByTestId('rerun-commands').textContent).toBe('gh run rerun 2000 --failed\ngh run rerun 2001 --failed');
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    await user.click(within(screen.getByTestId('ship-confirm')).getByTestId('approval-allow'));
    expect(rerun).toHaveBeenCalledTimes(1);
  });

  it('while a fix runs the agent\'s own push is held and the card says so, in Run without asking too; "Let the agent push" lifts it', async () => {
    const hold = vi.fn(() => ({}));
    const { user } = mount({ ...failing, 'review.get': () => review({ shipHold: true, fixSends: 1 }), 'pr.shipHold': hold }, {}, state('bypass'));
    const note = await screen.findByTestId('ship-held');
    expect(note).toHaveTextContent("The agent's own push is held while this fix runs");
    await user.click(screen.getByTestId('ship-let-push'));
    expect(hold).toHaveBeenCalledWith({ sessionId: 's1', on: false });
  });

  it('a failing PR is not in the Needs you list: the checks word is drawn on the Done row only', async () => {
    const { DoneRow } = await import('../inbox/DoneRow');
    const client = createFakeHost();
    const { setPr } = await import('../ship/usePr');
    const result = { sessionId: 's1', outcome: 'done', finishedAt: Date.now(), spokenSummary: 'Done.', files: { count: 2, add: 3, del: 1 }, summaryId: 'm1' } as never;
    const session = makeSession({ id: 's1', projectId: 'p1' });
    const { container } = renderWithIdx(<ul><DoneRow row={{ result, session, projectId: 'p1', unread: false } as never} now={Date.now()} active={false} /></ul>, { client, state: state() });
    expect(screen.queryByTestId('row-checks-failing')).toBeNull();
    act(() => setPr(client, 's1', prOpen('failing'), nine(['build'])));
    expect(await screen.findByTestId('row-checks-failing')).toHaveTextContent('Checks failing');
    expect(container.querySelector('[data-testid="inbox-done-row"]')).not.toBeNull();
    expect(client.calls.filter((c) => c.method === 'pr.checks')).toEqual([]); // the row calls nothing
  });
});

describe('keyboard (only while the card itself has focus)', () => {
  it('R, U and C act only on the focused card; keys typed elsewhere do nothing; Enter reviews', async () => {
    const { user, store } = mount({ 'git.status': () => gitClean });
    await ship();
    await user.keyboard('r');
    expect(store.getState().diffTarget).toBeNull(); // not focused: nothing happens
    screen.getByTestId('turn-end-card').focus();
    await user.keyboard('r');
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'm1' });
    await user.keyboard('c');
    expect(await screen.findByTestId('commit-sheet')).toBeInTheDocument(); // the sheet shows under the card when no ship bar is on screen
  });
});

describe('IDX-1183 UXC: Accept stages and a partial commit says which files it took', () => {
  it('UX-44: the card counts the files with something accepted, from the host marks', async () => {
    mount({ 'review.get': () => review({ accepted: [{ path: 'src/sort.py' }, { path: 'README.md', hunkHash: 'h1' }] }) });
    expect(await screen.findByTestId('turn-end-accepted')).toHaveTextContent('2 accepted');
  });

  it('UX-44: nothing accepted, nothing said', async () => {
    mount();
    await ship();
    expect(screen.queryByTestId('turn-end-accepted')).toBeNull();
  });

  it('UX-46: after a commit of 2 of 3 files the committed rows carry a check and the hash, and the card says "1 file not committed" with a Commit button', async () => {
    mount({ 'git.status': () => ({ ...gitCommitted, dirty: 1 }) });
    act(() => { setCommitted('s1', { sha: 'a1b2c3d4e5f6', branch: 'idx/abc123def456' }, ['src/sort.py', 'README.md']); });
    const left = await screen.findByTestId('turn-end-left');
    expect(left).toHaveTextContent('1 file not committed');
    const marks = screen.getAllByTestId('card-file-committed');
    expect(marks).toHaveLength(2);
    expect(marks[0]).toHaveTextContent('a1b2c3d');
    expect(document.querySelector('[data-changed-file="tests/t.py"] [data-testid="card-file-committed"]')).toBeNull();
    await userEvent.click(within(left).getByTestId('turn-end-commit-left'));
    expect(getShipUi('s1').sheet).toBe('commit');
  });

  it('UX-46: a commit that took every file leaves no "not committed" line', async () => {
    mount({ 'git.status': () => gitCommitted });
    act(() => { setCommitted('s1', { sha: 'a1b2c3d4e5f6', branch: 'idx/abc123def456' }, ['src/sort.py', 'README.md', 'tests/t.py']); });
    await ship();
    expect(screen.queryByTestId('turn-end-left')).toBeNull();
    expect(screen.getAllByTestId('card-file-committed')).toHaveLength(3);
  });
});

describe('IDX-1183 UXC: one send for everything waiting, and a fix that is still running says so', () => {
  const failing = { 'git.status': () => gitPushed, 'pr.checks': () => ({ pr: prOpen('failing'), checks: nine(['build']) }) };
  const draft = { id: 'c1', path: 'src/a.ts', side: 'new' as const, line: 3, endLine: 3, lineText: ['x'], text: 'rename this', state: 'draft' as const, at: 1 };
  it('UX-48: a review comment waiting and the failing checks go in ONE send, and the button says so', async () => {
    const send = vi.fn(() => ({ messageId: 'u9' }));
    const { user, client } = mount({ ...failing, 'pr.sendFailure': send, 'review.get': () => review({ comments: [draft] }) });
    const btn = await screen.findByTestId('ship-action-send-failure');
    await waitFor(() => expect(btn).toHaveTextContent('Send to agent (failure + 1 comment)'));
    await user.click(btn);
    expect(calls(client, 'pr.sendFailure')).toEqual([{ sessionId: 's1', withComments: ['c1'] }]);
    expect(calls(client, 'review.sendComments')).toHaveLength(0);
  });
  it('R2-43: while the fix from the last send is still running the button says "Fix running…" (a send is still allowed by the same rules)', async () => {
    const send = vi.fn(() => ({ messageId: 'u9' }));
    const { user } = mount({ ...failing, 'pr.sendFailure': send, 'review.get': () => review() });
    await user.click(await screen.findByTestId('ship-action-send-failure'));
    await waitFor(() => expect(screen.getByTestId('ship-action-send-failure')).toHaveTextContent('Fix running…'));
    expect(screen.getByTestId('ship-action-send-failure')).not.toBeDisabled();
  });
});
