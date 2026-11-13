import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { check, nine, prOpen } from '../test/shipFixtures';
import { renderWithIdx } from '../test/render';
import { chipWord, deriveShip } from './model';
import { PrChip } from './PrChip';
import { PrMeta } from './PrMeta';
import { resetShipStore } from './shipStore';

vi.mock('../host/preload', () => ({ preload: () => ({ openExternal: vi.fn() }) }));
afterEach(() => resetShipStore());

describe('PR chip and sidebar mark (spec 5.7)', () => {
  it('words on hover: "Checks running 3 of 9", "Checks passed", "2 checks failing"; a glyph shape beside each', () => {
    expect(chipWord(prOpen('pending'), nine([], 6))).toEqual({ hover: 'Checks running 3 of 9', short: 'Checks running', glyph: 'pending' });
    expect(chipWord(prOpen('passing'), nine([]))).toEqual({ hover: 'Checks passed', short: 'Checks passed', glyph: 'pass' });
    expect(chipWord(prOpen('failing'), nine(['a', 'b']))).toEqual({ hover: '2 checks failing', short: 'Checks failing', glyph: 'fail' });
  });

  it('a chip in the header: "#894" + glyph + word; the hover title carries the full words', async () => {
    const { user } = renderWithIdx(<PrChip sessionId="s1" pr={prOpen('failing')} checks={nine(['a', 'b'])} onPress={() => undefined} />);
    const chip = screen.getByTestId('pr-chip');
    expect(chip).toHaveTextContent('#894');
    expect(chip).toHaveTextContent('Checks failing');
    expect(chip).not.toHaveAttribute('title');
    expect(chip).toHaveAttribute('aria-label', 'PR #894: 2 checks failing');
    await user.hover(chip);
    expect(await screen.findByRole('tooltip', { name: 'PR #894: 2 checks failing' })).toBeInTheDocument();
    expect(chip).toHaveAttribute('data-glyph', 'fail');
  });

  it('the sidebar mark shows only when a PR exists, from the pr event, and calls the host for nothing', () => {
    const client = createFakeHost();
    renderWithIdx(<PrMeta sessionId="s1" />, { client });
    expect(screen.queryByTestId('row-pr')).toBeNull();
    act(() => client.emit('pr', { type: 'pr', sessionId: 's1', pr: prOpen('pending'), checks: [check('build', 'pending')] }));
    // The glyph alone sits on the row (a long title keeps its room); the number and the word are the hover and the label.
    expect(screen.getByTestId('row-pr')).toHaveAttribute('aria-label', expect.stringContaining('#894'));
    expect(screen.getByTestId('row-pr')).not.toHaveTextContent('#894');
    expect(screen.getByTestId('row-pr')).toHaveAttribute('data-glyph', 'pending');
    act(() => client.emit('pr', { type: 'pr', sessionId: 's1', pr: prOpen('failing'), checks: [check('build', 'fail')] }));
    expect(screen.getByTestId('row-pr')).toHaveAttribute('data-glyph', 'fail');
    act(() => client.emit('pr', { type: 'pr', sessionId: 's1', pr: null, checks: [] }));
    expect(screen.queryByTestId('row-pr')).toBeNull();
    expect(client.calls).toEqual([]);
  });

  it('checks do not move the Needs you or Inbox counts: the attention and inbox modules never read ship state', async () => {
    const mods = import.meta.glob(['../inbox/inboxModel.ts', '../store/attention.ts', '../store/selectors.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(mods).length).toBe(3);
    for (const [p, src] of Object.entries(mods)) expect(/ship\/|\busePr\b|PrCheck/.test(src), p).toBe(false);
  });

  it('deriveShip never says committed for a pushed branch or a dirty folder', () => {
    const base = { repo: true, branch: 'b', copy: false, protected: false, defaultBranch: 'main', upstream: null, ahead: 1, behind: 0, dirty: 2, lastCommit: { sha: 'abcdef123456', subject: 's', pushed: false } };
    // other files still changed (a .env the chat never touched): the commit made here is still the commit
    expect(deriveShip({ git: base, pr: null, checks: [], committedHere: { sha: 'abcdef123456', branch: 'b' } })?.kind).toBe('committed');
    // a commit this window cannot account for, with the folder dirty: uncommitted
    expect(deriveShip({ git: base, pr: null, checks: [], committedHere: null })?.kind).toBe('changed');
    expect(deriveShip({ git: base, pr: null, checks: [], committedHere: { sha: '999999999999', branch: 'b' } })?.kind).toBe('changed');
    expect(deriveShip({ git: { ...base, dirty: 0 }, pr: null, checks: [], committedHere: null })?.kind).toBe('committed');
    expect(deriveShip({ git: { ...base, dirty: 0, lastCommit: { ...base.lastCommit, pushed: true }, upstream: null }, pr: null, checks: [], committedHere: null })).toBeNull();
  });
});
