import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { prOpen, prPlan } from '../test/shipFixtures';
import { renderWithIdx } from '../test/render';
import { ShipSheet } from './ShipSheet';
import { getShipUi, openSheet, resetShipStore } from './shipStore';

const open = vi.fn();
vi.mock('../host/preload', () => ({ preload: () => ({ openExternal: open }) }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); window.localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); resetShipStore(); open.mockClear(); });

const WRITES = ['git.commit', 'git.renameBranch', 'pr.create', 'pr.rerunFailed', 'pr.sendFailure'];
const writes = (c: { calls: { method: string }[] }): string[] => c.calls.map((x) => x.method).filter((m) => WRITES.includes(m));

function mount(p = prPlan(), extra: Parameters<typeof createFakeHost>[0] = {}) {
  const create = vi.fn((_p: unknown) => prOpen('pending'));
  const client = createFakeHost({ 'pr.plan': () => p, 'pr.create': create, ...extra });
  openSheet('s1', 'ship');
  const r = renderWithIdx(<ShipSheet sessionId="s1" />, { client, state: { sessions: { s1: { id: 's1', projectId: 'p1' } as never } } });
  return { ...r, client, create };
}
const tap = async (el: HTMLElement): Promise<void> => { fireEvent.click(el, { detail: 1 }); await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
const allow = (): HTMLElement => screen.getByTestId('approval-allow');

describe('Ship sheet: push and open a pull request (spec 5.4)', () => {
  it('shows what leaves this Mac before anything does: remote, repository and visibility, branch, base, commits, title, body', async () => {
    const { client } = mount();
    await screen.findByTestId('ship-commits');
    expect(screen.getByTestId('ship-remote')).toHaveTextContent('origin (o/r)');
    expect(screen.getByTestId('ship-remote')).not.toHaveTextContent('file://');
    expect(screen.queryByTestId('ship-commands')).toBeNull();
    expect(screen.getByTestId('ship-repo')).toHaveTextContent('o/r · private');
    expect(screen.getByTestId('ship-head')).toHaveValue('feat/ABC-12-x');
    expect(screen.getByTestId('ship-base')).toHaveTextContent('dev'); // ticket 1164: the kit Select (a button with the chosen base)
    expect(within(screen.getByTestId('ship-commits')).getByTestId('ship-commit')).toHaveTextContent(/a1b2c3d.*ABC-12 Add is_sorted helper/);
    expect(screen.getByTestId('ship-title')).toHaveValue('ABC-12 Add is_sorted helper');
    expect(screen.getByTestId('ship-body')).toHaveValue('Add is_sorted helper\n\nFiles: 2 (+21 −2)');
    expect(writes(client)).toEqual([]);
  });

  it('IDX-1183 UX-47: a private repository takes ONE confirm: the sheet shows the exact push and gh commands, and one press runs them', async () => {
    const { create } = mount();
    await screen.findByTestId('ship-commits');
    expect(screen.queryByTestId('ship-commands')).toBeNull();
    await tap(screen.getByTestId('ship-show-commands'));
    expect(screen.getByTestId('ship-sends')).toHaveTextContent('This sends to o/r on GitHub:');
    expect(screen.getByTestId('ship-commands').textContent).toBe('git push -u origin feat/ABC-12-x\ngh pr create --base dev --head feat/ABC-12-x --title "ABC-12 Add is_sorted helper" --body-file -');
    expect(screen.queryByTestId('approval-confirm')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    await tap(allow());
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toEqual({ sessionId: 's1', base: 'dev', title: 'ABC-12 Add is_sorted helper', body: 'Add is_sorted helper\n\nFiles: 2 (+21 −2)', draft: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(getShipUi('s1').sheet).toBeNull();
  });

  it('a public repository is High: the visibility word is red, the button is Review, and only a hold runs it', async () => {
    const { create } = mount(prPlan({ visibility: 'public' }));
    await screen.findByTestId('ship-commits');
    expect(screen.getByTestId('ship-visibility')).toHaveTextContent('public');
    expect(screen.getByTestId('ship-visibility').className).toContain('text-error-foreground');
    expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'high');
    expect(screen.getByTestId('approval-review')).toBeInTheDocument();
    await tap(screen.getByTestId('approval-review'));
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ship-commands')).toBeNull();
    await tap(screen.getByTestId('ship-show-commands'));
    expect(screen.getByTestId('ship-commands').textContent).toContain('gh pr create');
    fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(SERIOUS_APPROVAL.holdMs + 50); });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a public repository sends confirmPublic only after the hold, with the plan token', async () => {
    const { create } = mount(prPlan({ visibility: 'public', token: 'ptok' }));
    await screen.findByTestId('ship-commits');
    await tap(screen.getByTestId('approval-review'));
    expect(create).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(SERIOUS_APPROVAL.holdMs + 50); });
    expect(create.mock.calls[0]![0]).toMatchObject({ confirmPublic: true, planToken: 'ptok' });
  });

  it('a private repository never sends confirmPublic', async () => {
    const { create } = mount();
    await screen.findByTestId('ship-commits');
    await tap(allow());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await tap(allow());
    expect(create.mock.calls[0]![0]).not.toHaveProperty('confirmPublic');
  });

  it('an already pushed branch runs only gh pr create and says Open PR; Draft adds --draft and is remembered per project', async () => {
    const { create } = mount(prPlan({ pushed: true }));
    await screen.findByTestId('ship-commits');
    expect(allow()).toHaveTextContent('Open PR');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Open as draft' }));
    await tap(screen.getByTestId('ship-show-commands'));
    await tap(allow());
    expect(screen.getByTestId('ship-commands').textContent).toBe('gh pr create --base dev --head feat/ABC-12-x --title "ABC-12 Add is_sorted helper" --body-file - --draft');
    expect(screen.queryByText(/git push/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await tap(allow());
    expect(create.mock.calls[0]![0]).toMatchObject({ draft: true });
    expect(window.localStorage.getItem('ship:draft:p1')).toBe('1');
  });

  it('Enter in the title or branch field pushes and opens nothing (negative)', async () => {
    const { create, client } = mount();
    await screen.findByTestId('ship-commits');
    for (const id of ['ship-title', 'ship-head']) { fireEvent.keyDown(screen.getByTestId(id), { key: 'Enter' }); fireEvent.keyPress(screen.getByTestId(id), { key: 'Enter', charCode: 13 }); }
    expect(create).not.toHaveBeenCalled();
    expect(writes(client)).toEqual([]);
    expect(screen.queryByTestId('approval-confirm')).toBeNull();
  });

  describe('ticket key in the title (5.5)', () => {
    it('no key found: "No ticket key" shows and the button stays disabled until a key is typed at the start (never invented)', async () => {
      const { create } = mount(prPlan({ key: null, title: 'Add helper' }));
      await screen.findByTestId('ship-commits');
      expect(screen.getByTestId('ship-no-key')).toHaveTextContent('No ticket key');
      expect(screen.getByTestId('ship-key-hint')).toHaveTextContent("This repository's PR titles need a key, like IDX-123");
      expect(screen.getByTestId('ship-title')).toHaveValue('Add helper'); // IDX did not make one up
      expect(allow()).toBeDisabled();
      await tap(allow());
      expect(create).not.toHaveBeenCalled();
      fireEvent.change(screen.getByTestId('ship-title'), { target: { value: 'ABC-99 Add helper' } });
      expect(allow()).not.toBeDisabled();
      expect(screen.queryByTestId('ship-no-key')).toBeNull();
    });

    it('the missing-key hint is said once, and the base is a drawn select with a chevron (IDX-1183)', async () => {
      mount(prPlan({ key: null, title: 'Add helper' }));
      await screen.findByTestId('ship-commits');
      const sheet = screen.getByTestId('ship-sheet');
      expect(within(sheet).queryAllByText(/need a key|ticket key/i).map((n) => n.textContent)).toHaveLength(2); // the short label and the one hint, no third line
      expect(screen.queryByTestId('ship-blocked')).toBeNull();
      expect(screen.getByTestId('ship-base')).toHaveAttribute('data-kit', 'select');
    });

    it('"Open without a key" enables it and sends allowNoKey', async () => {
      const { create } = mount(prPlan({ key: null, title: 'Add helper' }));
      await screen.findByTestId('ship-commits');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Open without a key' }));
      expect(allow()).not.toBeDisabled();
      await tap(allow());
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      await tap(allow());
      expect(create.mock.calls[0]![0]).toMatchObject({ title: 'Add helper', allowNoKey: true });
    });
  });

  it('a protected branch is never pushed from here: the button is disabled with the reason (negative)', async () => {
    const { create } = mount(prPlan({ head: 'release/2.0', base: 'main', bases: ['main'] }));
    await screen.findByTestId('ship-commits');
    expect(screen.getByTestId('ship-blocked')).toHaveTextContent('release/2.0 is a protected branch');
    expect(allow()).toBeDisabled();
    await tap(allow());
    expect(create).not.toHaveBeenCalled();
  });

  it('no control offers a force push, a force-with-lease, a delete or tags (negative)', async () => {
    mount();
    await screen.findByTestId('ship-commits');
    const sheet = screen.getByTestId('ship-sheet');
    expect(within(sheet).queryAllByRole('button', { name: /force|lease|delete|tags|mirror/i })).toEqual([]);
    expect(sheet.textContent).not.toMatch(/--force|force-with-lease|--delete|--tags|--mirror/);
    // the base list never offers the head as its own base
    fireEvent.click(screen.getByTestId('ship-base'));
    for (const o of screen.getAllByRole('option')) expect(o.textContent).not.toBe('feat/ABC-12-x');
  });

  it('gh missing, signed out and a rejected push use the spec words and keep the sheet open', async () => {
    for (const [message, words] of [['gh: command not found', 'was not found on the Mac. Install it there'], ['You are not logged in to any GitHub hosts', 'gh is not signed in: run gh auth login in a terminal'], ['! [rejected] x -> x (non-fast-forward)', 'The remote branch has commits this one does not. Pull and merge by hand, then push again.']] as const) {
      const { unmount } = mount(prPlan(), { 'pr.create': () => { throw new Error(message); } });
      await screen.findByTestId('ship-commits');
      await tap(allow());
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      await tap(allow());
      expect(screen.getByTestId('ship-error')).toHaveTextContent(words);
      expect(getShipUi('s1').sheet).toBe('ship');
      unmount();
    }
  });

  it('renaming the branch before the first push is its own press; push waits until it is applied', async () => {
    const rename = vi.fn((p: { name: string }) => ({ branch: p.name }));
    mount(prPlan({ head: 'idx/abc123' }), { 'git.renameBranch': rename });
    await screen.findByTestId('ship-commits');
    fireEvent.change(screen.getByTestId('ship-head'), { target: { value: 'feat/ABC-12-sort' } });
    expect(allow()).toBeDisabled();
    expect(rename).not.toHaveBeenCalled();
    await tap(screen.getByTestId('ship-rename'));
    expect(rename).toHaveBeenCalledWith({ sessionId: 's1', name: 'feat/ABC-12-sort' });
  });
});
