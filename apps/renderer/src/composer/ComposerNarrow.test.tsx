import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { fittedLabelMin, groupRoom, hintFits, type PickerBox, shrinkWeights, type ToolbarBox } from './toolbarFit';

const state = {
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
  profiles: [makeProfile({ id: 'personal', label: 'A very long personal profile label' })],
};

// Chrome (icon + chevron + padding) 44 per chip; labels 110 / 60 / 150 natural; min 48; gap 4; actions 60; hint 150.
const chip = (role: PickerBox['role'], natural: number, label = natural): PickerBox => ({ role, chip: 44 + label, label, natural, min: 48 });
const box = (content: number, labels: Partial<Record<PickerBox['role'], number>> = {}): ToolbarBox => ({
  content, gap: 4, actions: 60, hint: 150,
  pickers: [chip('model', 110, labels.model ?? 110), chip('mode', 60, labels.mode ?? 60), chip('profile', 150, labels.profile ?? 150)],
});
// Hint needs: model 44+48 + mode 44+60 + profile 44+48 + 2 gaps (8) = 296; + 4 + 150 + 4 + 60 = 514.
describe('hintFits: profile → model → hint → mode', () => {
  it('unmeasured is roomy', () => expect(hintFits(box(0))).toBe(true));
  it('shows while profile and model can still give way, whatever they currently render at', () => {
    expect(hintFits(box(514))).toBe(true);
    expect(hintFits(box(514, { profile: 48, model: 48 }))).toBe(true);
  });
  it('hides once profile and model are at their minimum and it still does not fit', () => {
    expect(hintFits(box(513))).toBe(false);
  });
  it('never counts the mode label as shrinkable before the hint goes', () => {
    expect(hintFits(box(514, { mode: 10 }))).toBe(true);
    expect(hintFits({ ...box(514), pickers: box(514).pickers.map((p) => (p.role === 'mode' ? { ...p, natural: 61 } : p)) })).toBe(false);
  });
  it('a label shorter than the minimum only needs its own width', () => {
    const b = box(466);
    expect(hintFits({ ...b, pickers: b.pickers.map((p) => (p.role === 'profile' ? chip('profile', 0) : p)) })).toBe(true);
  });
});

describe('Composer toolbar structure', () => {
  it('shrink order and min label width are wired on the chips', () => {
    renderWithIdx(<Composer />, { state });
    const toolbar = screen.getByRole('group', { name: 'Message options' });
    expect(toolbar).toHaveClass('flex-wrap');
    expect(screen.getByRole('group', { name: 'Chat settings' })).toHaveClass('min-w-(--pickers-min)', 'flex-1');
    const order = { profile: 'shrink-1000000!', model: 'shrink-1000!', mode: 'shrink!' };
    for (const [role, cls] of Object.entries(order)) {
      const c = toolbar.querySelector(`[data-picker="${role}"]`);
      expect(c).toHaveClass(cls);
      expect(c).toHaveClass('min-w-(--picker-min)');
      // IDX-632: every chip keeps its truncating label, except the fixed CLI chip of a started chat (icon only; the name is its aria-label).
      if (role === 'profile') { expect(c?.querySelector('[data-picker-label]')).toBeNull(); expect(c).toHaveAccessibleName(/^CLI: /); } else expect(c?.querySelector('[data-picker-label]')).toHaveClass('truncate');
    }
    cleanup();
    renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    const label = screen.getByRole('button', { name: /^CLI:/ }).querySelector('[data-picker-label]');
    expect(label).toHaveClass('truncate');
    expect(label).toHaveTextContent('Claude');
  });
  it('a running turn shows the hint (jsdom has no layout, so it counts as roomy) plus an invisible, text-free measuring probe', () => {
    renderWithIdx(<Composer />, { state });
    expect(screen.getByText(/send now/)).toBeInTheDocument();
    const probe = document.querySelector('[data-hint-probe]');
    expect(probe).toHaveAttribute('aria-hidden', 'true');
    expect(probe).toHaveAttribute('data-text', '↵ send · ⌃↵ send now · ⌘↵ redirect');
    expect(probe).toBeEmptyDOMElement();
  });
});

describe('shrinkWeights: only the chips that must give way shrink', () => {
  // DOM order model, mode, profile; chrome 44, naturals 110 / 60 / 150, min 48, gap 4.
  const ps = [chip('model', 110), chip('mode', 60), chip('profile', 150)];
  // full = 154 + 104 + 194 + 8 = 460
  it('all fit: nothing but the profile is even allowed to shrink', () => expect(shrinkWeights(ps, 460, 4)).toEqual([0, 0, 1_000_000]));
  it('short of room: profile shrinks alone while that suffices', () => expect(shrinkWeights(ps, 360, 4)).toEqual([0, 0, 1_000_000]));
  it('profile at its min and still short: model joins, mode keeps its label', () => expect(shrinkWeights(ps, 350, 4)).toEqual([1_000, 0, 1_000_000]));
  it('model at its min too: mode shrinks last', () => expect(shrinkWeights(ps, 290, 4)).toEqual([1_000, 1, 1_000_000]));
  // ticket 504: the Chat settings chip's word always gives way first; the others then need less, so they hold their labels longer.
  const withSettings = [...ps, chip('settings', 70)];
  it('Chat settings word gives way first: with room for it at its min, the others hold their labels', () => expect(shrinkWeights(withSettings, 556, 4)).toEqual([0, 0, 1_000_000, 1_000_000_000]));
  it('Chat settings and profile at their min and still short: model joins', () => expect(shrinkWeights(withSettings, 450, 4)).toEqual([1_000, 0, 1_000_000, 1_000_000_000]));
});

describe('measureToolbar (responsive matrix regression)', () => {
  it('re-measures a chip free of its previous pin: an icon-only chip drops a stale label-sized min', async () => {
    const { measureToolbar } = await import('./toolbarFit');
    const bar = document.createElement('div');
    bar.innerHTML = '<div data-pickers><button data-picker="model"></button></div><div data-actions></div>';
    const chip = bar.querySelector<HTMLElement>('[data-picker]')!;
    chip.style.setProperty('--picker-min', '116px'); // pinned while it still had a label
    // A pinned chip renders at its min; unpinned, the icon-only chip is 60 wide.
    chip.getBoundingClientRect = () => ({ width: chip.style.getPropertyValue('--picker-min') ? 116 : 60 }) as DOMRect;
    measureToolbar(bar);
    expect(chip.style.getPropertyValue('--picker-min')).toBe('60px');
  });
});

// IDX-484: a pane too narrow for every chip's minimum (a panel splitter dragged to its end) must not push the Mode chip out.
describe('fittedLabelMin: the picker group never outgrows its container', () => {
  // Four chips (CLI, Model, Effort, Mode): chrome 44 each, naturals 60 / 110 / 50 / 120, label min 48, gap 4.
  const four = (role: PickerBox['role'][] = ['profile', 'model', 'model', 'mode']) => [60, 110, 50, 120].map((n, i) => ({ ...chip(role[i] ?? 'model', n) }));
  const total = (ps: ReturnType<typeof four>, m: number) => ps.reduce((s, p) => s + 44 + Math.min(p.natural, m), 0) + 4 * (ps.length - 1);
  it('keeps the label minimum while it fits', () => expect(fittedLabelMin(four(), total(four(), 48), 4, 48)).toBe(48));
  it('unmeasured is roomy', () => expect(fittedLabelMin(four(), 0, 4, 48)).toBe(48));
  it('gives the labels up together, one pixel at a time, until the chips fit', () => {
    const ps = four();
    for (const available of [total(ps, 48) - 1, total(ps, 48) - 15, total(ps, 30), total(ps, 0)]) {
      const m = fittedLabelMin(ps, available, 4, 48);
      expect(total(ps, m)).toBeLessThanOrEqual(available);
      expect(m).toBeLessThan(48);
    }
  });
  it('goes icon-only, never negative, when even the chrome does not fit', () => expect(fittedLabelMin(four(), 100, 4, 48)).toBe(0));
});

describe('Composer toolbar at a narrow width (IDX-484)', () => {
  it('keeps every standard control in place and in order: CLI, Model, Effort (dimmed), Mode', () => {
    renderWithIdx(<Composer />, { state });
    const group = screen.getByRole('group', { name: 'Chat settings' });
    const order = Array.from(group.querySelectorAll('[data-picker]')).map((e) => (e as HTMLElement).dataset.picker);
    expect(order).toEqual(['profile', 'model', 'effort', 'mode', 'settings']);
    // Every chip may shrink to its minimum and no further; none is ever removed or hidden by width.
    for (const c of group.querySelectorAll<HTMLElement>('[data-picker]')) expect(c).toHaveClass('min-w-(--picker-min)');
    expect(group).toHaveClass('min-w-(--pickers-min)');
    expect(screen.getByRole('group', { name: 'Message options' })).toHaveClass('flex-wrap');
  });
});

describe('groupRoom (IDX-484): the group shares its row only when its minimums fit beside the other items', () => {
  it('beside the actions when the minimums fit', () => expect(groupRoom(316, 232, [60], 4)).toBe(252));
  it('the whole row when they do not (the actions wrap below)', () => expect(groupRoom(316, 260, [60], 4)).toBe(316));
  it('the 336 px pane of the bug: Mode now has to give way (weights > 0) instead of poking 15 px out', () => {
    // CLI 32, Model 52, Effort 32 (icon only), Mode 56 chrome + 83 label; minimums 32 / 52 / 32 / 104.
    const ps = [{ role: 'profile', chip: 32, label: 0, natural: 0, min: 48 }, { role: 'model', chip: 52, label: 0, natural: 0, min: 48 },
      { role: 'effort' as PickerBox['role'], chip: 32, label: 0, natural: 0, min: 48 }, { role: 'mode', chip: 139, label: 83, natural: 83, min: 48 }] as PickerBox[];
    const room = groupRoom(316, 232, [60], 4);
    const w = shrinkWeights(ps, room, 4);
    expect(w[3]).toBeGreaterThan(0);
  });
});
