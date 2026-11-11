import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { plan, protectedPlan } from '../test/shipFixtures';
import { renderWithIdx } from '../test/render';
import { CommitSheet } from './CommitSheet';
import { ShipSheets } from './ShipParts';
import { getShipUi, openSheet, resetShipStore } from './shipStore';

vi.mock('../host/preload', () => ({ preload: () => ({ openExternal: vi.fn() }) }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); resetShipStore(); });

const WRITES = ['git.commit', 'git.undoCommit', 'git.renameBranch', 'pr.create', 'pr.rerunFailed', 'pr.sendFailure'];
const writes = (c: { calls: { method: string }[] }): string[] => c.calls.map((x) => x.method).filter((m) => WRITES.includes(m));

function mount(p = plan(), extra: Parameters<typeof createFakeHost>[0] = {}) {
  const commit = vi.fn((_p: unknown) => ({ sha: 'a1b2c3d4e5f6a7b8', branch: 'idx/abc123def456' }));
  const client = createFakeHost({ 'git.commitPlan': () => p, 'git.commit': commit, ...extra });
  openSheet('s1', 'commit');
  const r = renderWithIdx(<CommitSheet sessionId="s1" />, { client });
  return { ...r, client, commit };
}
const row = (path: string): HTMLElement => document.querySelector(`[data-testid="commit-file"][data-path="${path}"]`) as HTMLElement;
const tick = (path: string): HTMLInputElement => within(row(path)).getByRole('checkbox') as HTMLInputElement;
const answer = (id = 'approval-allow'): HTMLElement => screen.getByTestId(id);
const tap = async (el: HTMLElement): Promise<void> => { fireEvent.click(el, { detail: 1 }); await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };

describe('Commit sheet (spec 5.1)', () => {
  it('on a protected branch the choice is a drawn radio pair and the warning has a shape, not only grey text (IDX-1183)', async () => {
    mount(protectedPlan());
    await screen.findByTestId('commit-branch-choice');
    expect(document.querySelectorAll('[data-testid="commit-branch-choice"] [data-radio]')).toHaveLength(2);
    expect(screen.getByTestId('commit-branch-line')).toHaveAttribute('data-protected', 'true');
    expect(screen.getByTestId('commit-branch-line').querySelector('svg')).not.toBeNull();
  });

  it('only the files this chat changed start ticked; untracked files from elsewhere and a .env never do (the 43-file case)', async () => {
    mount();
    await screen.findByTestId('commit-files');
    expect(tick('src/sort.py').checked).toBe(true);
    expect(tick('README.md').checked).toBe(true);
    expect(tick('notes.txt').checked).toBe(false);
    expect(tick('.env').checked).toBe(false);
    expect(within(row('notes.txt')).getAllByTestId('commit-tag').map((t) => t.textContent)).toEqual(['Not from this chat · Untracked']); // IDX-1183: one plain word per row
    expect(within(row('README.md')).getByTestId('commit-tag')).toHaveTextContent('Not reviewed (2 changes)');
  });

  it('"Not reviewed" shows only on a tracked file this chat changed: never on files from elsewhere, and never on an untracked file (no noise)', async () => {
    const base = plan();
    const files = [...base.files, { path: 'src/new.py', status: 'added' as const, add: 12, del: 0, fromChat: true, untracked: true, unreviewed: 1 }];
    // Its own chat id: the sheet shares one in-flight plan per chat.
    const client = createFakeHost({ 'git.commitPlan': () => plan({ files }) });
    openSheet('s9', 'commit');
    renderWithIdx(<CommitSheet sessionId="s9" />, { client });
    await screen.findByTestId('commit-files');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const tags = (p: string): string[] => within(row(p)).queryAllByTestId('commit-tag').map((t) => t.textContent ?? '');
    expect(tags('src/sort.py')).toEqual([]); // reviewed
    expect(tags('README.md')).toEqual(['Not reviewed (2 changes)']);
    // A new file the chat made is untracked too: "Untracked" says it.
    expect(tags('src/new.py')).toEqual(['Untracked']);
    for (const p of ['notes.txt', '.env']) expect(tags(p).some((t) => t.startsWith('Not reviewed'))).toBe(false);
  });

  it('commits exactly the ticked paths with the edited message: one press on a chat copy, nothing before it', async () => {
    const { client, commit } = mount();
    await screen.findByTestId('commit-files');
    expect(writes(client)).toEqual([]); // opening the sheet writes nothing
    fireEvent.click(tick('README.md')); // untick one
    fireEvent.change(screen.getByTestId('commit-subject'), { target: { value: 'ABC-12 Sort helper' } });
    await tap(answer());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('commit-body')).toHaveValue('Added the helper.\n\nFiles: 1 (+18 −2)');
    expect(commit.mock.calls[0]![0]).toEqual({ sessionId: 's1', paths: ['src/sort.py'], subject: 'ABC-12 Sort helper', body: 'Added the helper.\n\nFiles: 1 (+18 −2)' });
    expect(getShipUi('s1').committed).toEqual({ sha: 'a1b2c3d4e5f6a7b8', branch: 'idx/abc123def456' });
  });

  // These two use their own chat ids: the sheet shares one in-flight plan per chat.
  function mountOwn(sid: string, files: ReturnType<typeof plan>['files']) {
    const commit = vi.fn((_p: unknown) => ({ sha: 'a1b2c3d4e5f6a7b8', branch: 'idx/abc123def456' }));
    const client = createFakeHost({ 'git.commitPlan': () => plan({ files }), 'git.commit': commit });
    openSheet(sid, 'commit');
    return { ...renderWithIdx(<CommitSheet sessionId={sid} />, { client }), commit };
  }
  it('IDX-1183 UX-44: Accept stages: once anything was accepted, the sheet starts from the accepted files only, and the commit remembers which files it took', async () => {
    const { commit } = mountOwn('s7', plan().files.map((f) => (f.path === 'README.md' ? { ...f, accepted: 2 } : f)));
    await screen.findByTestId('commit-files');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(tick('README.md').checked).toBe(true);
    expect(tick('src/sort.py').checked).toBe(false); // this chat's file, but nothing in it was accepted
    expect(screen.getByTestId('commit-tick-accepted')).toHaveTextContent('Only accepted (1)');
    expect(screen.getByTestId('commit-body')).toHaveValue('Added the helper.\n\nFiles: 1 (+3 −0)');
    await tap(answer());
    expect((commit.mock.calls[0]![0] as { paths: string[] }).paths).toEqual(['README.md']);
    expect(getShipUi('s7').committedPaths).toEqual(['README.md']);
  });

  it('with nothing accepted the sheet starts from the files this chat changed, as before', async () => {
    mountOwn('s8', plan().files.map((f) => ({ ...f, accepted: 0 })));
    await screen.findByTestId('commit-files');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(tick('src/sort.py').checked).toBe(true);
    expect(tick('README.md').checked).toBe(true);
    expect(screen.queryByTestId('commit-tick-accepted')).toBeNull();
  });

  it('the commit button is disabled with no ticks, and with no subject (negative)', async () => {
    const { commit } = mount();
    await screen.findByTestId('commit-files');
    fireEvent.click(tick('src/sort.py'));
    fireEvent.click(tick('README.md'));
    expect(answer()).toBeDisabled();
    expect(screen.getByTestId('commit-blocked')).toHaveTextContent('Tick at least one file');
    await tap(answer());
    fireEvent.click(tick('src/sort.py'));
    fireEvent.change(screen.getByTestId('commit-subject'), { target: { value: '   ' } });
    expect(answer()).toBeDisabled();
    expect(commit).not.toHaveBeenCalled();
  });

  it('Enter in a text field commits nothing (negative)', async () => {
    const { commit } = mount();
    await screen.findByTestId('commit-files');
    fireEvent.keyDown(screen.getByTestId('commit-subject'), { key: 'Enter' });
    fireEvent.keyPress(screen.getByTestId('commit-subject'), { key: 'Enter', charCode: 13 });
    expect(commit).not.toHaveBeenCalled();
    expect(screen.queryByTestId('approval-confirm')).toBeNull();
  });

  it('a refused hook or any host error shows and the sheet stays; "committed" is not claimed', async () => {
    mount(plan(), { 'git.commit': () => { throw new Error('pre-commit hook failed\nlint error line'); } });
    await screen.findByTestId('commit-files');
    await tap(answer());
    expect(screen.getByTestId('ship-error')).toHaveTextContent('A git hook stopped the commit. Nothing was committed.');
    expect(getShipUi('s1').committed).toBeNull();
    expect(getShipUi('s1').sheet).toBe('commit');
  });

  it('missing git identity and another chat working in the folder block the commit with the spec words', async () => {
    mount(plan({ identity: false }));
    await screen.findByTestId('commit-files');
    expect(screen.getByTestId('commit-blocked')).toHaveTextContent('Git has no name and email for this folder. Set them with git config, then commit.');
    expect(answer()).toBeDisabled();
  });

  describe('on a protected branch', () => {
    it('defaults to a new branch with the suggested name; committing there is not the default', async () => {
      const { commit } = mount(protectedPlan());
      await screen.findByTestId('commit-files');
      expect(screen.getByTestId('commit-branch-line')).toHaveTextContent('On main: protected');
      expect(screen.getByTestId('commit-target-new')).toBeChecked();
      expect(screen.getByTestId('commit-new-branch')).toHaveValue('feat/ABC-12-add-is-sorted-helper');
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'low');
      await tap(answer());
      expect(commit.mock.calls[0]![0]).toMatchObject({ newBranch: 'feat/ABC-12-add-is-sorted-helper' });
      expect(commit.mock.calls[0]![0]).not.toHaveProperty('confirmProtected');
    });

    it('"Commit on main" is the Medium path: the branch and files are shown, a second press commits with confirmProtected', async () => {
      const { commit } = mount(protectedPlan());
      await screen.findByTestId('commit-files');
      fireEvent.click(screen.getByTestId('commit-target-here'));
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'medium');
      expect(screen.getByTestId('approval-risk')).toHaveTextContent('Medium risk');
      await tap(answer());
      expect(commit).not.toHaveBeenCalled();
      expect(screen.getByTestId('ship-confirm')).toHaveTextContent('Commit on main?');
      expect(screen.getByTestId('ship-detail-files')).toHaveTextContent('src/sort.py');
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      await tap(answer());
      expect(commit.mock.calls[0]![0]).toMatchObject({ confirmProtected: true });
      expect(commit.mock.calls[0]![0]).not.toHaveProperty('newBranch');
    });

    it('a new branch is refused while another chat works in the folder, with the spec words', async () => {
      mount(protectedPlan({ otherWriter: 'Fix login' }));
      await screen.findByTestId('commit-files');
      expect(screen.getByTestId('commit-blocked')).toHaveTextContent('Fix login is working in this folder. Wait for it, or start this work in a chat copy.');
      expect(answer()).toBeDisabled();
    });

    it('no control offers a force, or a push to the protected branch (negative)', async () => {
      mount(protectedPlan());
      await screen.findByTestId('commit-files');
      const sheet = screen.getByTestId('commit-sheet');
      expect(within(sheet).queryAllByRole('button', { name: /force|--force|push/i })).toEqual([]);
      expect(within(sheet).queryByText(/force/i)).toBeNull();
    });
  });

  describe('secret check (High risk)', () => {
    it('ticking a file with a finding shows file and line with the value masked, and the button becomes Review', async () => {
      const { commit } = mount();
      await screen.findByTestId('commit-files');
      expect(screen.queryByTestId('commit-secrets')).toBeNull(); // .env is unticked: nothing to block
      fireEvent.click(tick('.env'));
      const found = screen.getByTestId('commit-secret');
      expect(found).toHaveTextContent('.env:1 · GitHub token · ghp_');
      expect(found.textContent).not.toMatch(/ghp_[A-Za-z0-9]{20}/); // the real value is never printed
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'high');
      expect(answer('approval-review')).toHaveTextContent(SERIOUS_APPROVAL.copy.review);
      await tap(answer('approval-review'));
      expect(commit).not.toHaveBeenCalled(); // Review only opens the hold
    });

    it('commits only after the hold, and says the findings were reviewed', async () => {
      const { commit } = mount();
      await screen.findByTestId('commit-files');
      fireEvent.click(tick('.env'));
      await tap(answer('approval-review'));
      expect(commit).not.toHaveBeenCalled();
      fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      fireEvent.pointerUp(screen.getByTestId('approval-hold'));
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(commit).not.toHaveBeenCalled(); // letting go early sends nothing
      fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
      await act(async () => { await vi.advanceTimersByTimeAsync(SERIOUS_APPROVAL.holdMs + 50); });
      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit.mock.calls[0]![0]).toMatchObject({ secretsReviewed: true });
      expect((commit.mock.calls[0]![0] as { paths: string[] }).paths).toContain('.env');
    });

    it('unticking the file clears the finding and the button is Low again', async () => {
      mount();
      await screen.findByTestId('commit-files');
      fireEvent.click(tick('.env'));
      fireEvent.click(tick('.env'));
      expect(screen.queryByTestId('commit-secrets')).toBeNull();
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'low');
    });
  });

  it('sends the plan token it was given; a refused plan is read again and shown with the reason, never retried silently (negative)', async () => {
    let n = 0;
    const commit = vi.fn((_p: unknown) => { throw new Error('The files or the branch changed since the plan was made. Open it again.'); });
    const client = createFakeHost({ 'git.commitPlan': () => plan({ token: `tok${++n}` }), 'git.commit': commit });
    openSheet('s1', 'commit');
    renderWithIdx(<ShipSheets sessionId="s1" fixSends={0} runIds={[]} />, { client });
    await screen.findByTestId('commit-files');
    await tap(answer());
    expect(commit.mock.calls[0]![0]).toMatchObject({ planToken: 'tok1' });
    await screen.findByTestId('ship-notice');
    expect(screen.getByTestId('ship-notice')).toHaveTextContent('Open it again');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(client.calls.filter((c) => c.method === 'git.commitPlan')).toHaveLength(2); // read again
    expect(commit).toHaveBeenCalledTimes(1); // not retried
    expect(getShipUi('s1').sheet).toBe('commit'); // the sheet stays
  });

  it('Not now closes the sheet and writes nothing', async () => {
    const { client } = mount();
    await screen.findByTestId('commit-files');
    await tap(screen.getByTestId('approval-not-now'));
    expect(getShipUi('s1').sheet).toBeNull();
    expect(writes(client)).toEqual([]);
  });
});
