import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { hintFits, type PickerBox, shrinkWeights, type ToolbarBox } from './toolbarFit';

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
    expect(screen.getByRole('group', { name: 'Session settings' })).toHaveClass('min-w-(--pickers-min)', 'flex-1');
    const order = { profile: 'shrink-1000000!', model: 'shrink-1000!', mode: 'shrink!' };
    for (const [role, cls] of Object.entries(order)) {
      const c = toolbar.querySelector(`[data-picker="${role}"]`);
      expect(c).toHaveClass(cls);
      expect(c).toHaveClass('min-w-(--picker-min)');
      // The profile chip is icon-only once the session exists (its label is checked on a draft below).
      if (role !== 'profile') expect(c?.querySelector('[data-picker-label]')).toHaveClass('truncate');
    }
    cleanup();
    renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: {}, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } } });
    const label = screen.getByRole('button', { name: /^Profile:/ }).querySelector('[data-picker-label]');
    expect(label).toHaveClass('truncate');
    expect(label).toHaveTextContent('A very long personal profile label');
  });
  it('a running turn shows the hint (jsdom has no layout, so it counts as roomy) plus an invisible, text-free measuring probe', () => {
    renderWithIdx(<Composer />, { state });
    expect(screen.getByText(/to queue/)).toBeInTheDocument();
    const probe = document.querySelector('[data-hint-probe]');
    expect(probe).toHaveAttribute('aria-hidden', 'true');
    expect(probe).toHaveAttribute('data-text', '↵ to queue · ⌘↵ to redirect');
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
