import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { fittedLabelMin, groupRoom, hintFits, measureToolbar, type PickerBox, shrinkWeights, type ToolbarBox } from './toolbarFit';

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
  it('the row never wraps, and the model chip keeps its name however little room it has (it truncates, it is never hidden)', () => {
    renderWithIdx(<Composer />, { state });
    const toolbar = screen.getByRole('group', { name: 'Message options' });
    expect(toolbar).toHaveClass('flex-nowrap');
    const chip = toolbar.querySelector<HTMLElement>('[data-picker="model"]')!;
    // IDX-1370: it is cut in the middle (its tag kept), never at the end and never hidden.
    expect(chip.querySelector('[data-picker-label] [data-model-name]')).toHaveClass('overflow-hidden');
    expect(chip.querySelector('[data-picker-label]')).toHaveClass('min-w-6');
    expect(chip.querySelector('[data-picker-label]')!.textContent).not.toBe('');
  });
  it('a running turn keeps Stop in the send slot and does not put the mid-turn hint in the row', () => {
    renderWithIdx(<Composer />, { state });
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByText(/stop and send/)).toBeNull();
    expect(document.querySelector('[data-send-hint]')).toBeNull();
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

  it('IDX-1340: chips inside the lead and the trail are not counted twice, so a roomy row keeps the model name', async () => {
    const { measureToolbar } = await import('./toolbarFit');
    const bar = document.createElement('div');
    bar.innerHTML = '<div data-lead><button data-plus></button><div data-pickers><button data-picker="mode"><span data-picker-label></span></button></div></div>'
      + '<div data-trail><span data-ring></span><button data-picker="model"><span data-picker-label></span></button><div data-actions></div></div>';
    document.body.append(bar);
    const box = (el: Element, w: number, natural?: number) => {
      (el as HTMLElement).getBoundingClientRect = () => ({ width: w }) as DOMRect;
      if (natural !== undefined) Object.defineProperty(el, 'scrollWidth', { value: natural });
    };
    Object.defineProperty(bar, 'clientWidth', { value: 650 });
    const mode = bar.querySelector('[data-picker=mode]')!;
    const model = bar.querySelector('[data-picker=model]')!;
    box(bar.querySelector('[data-lead]')!, 36 + 167); box(mode, 167); box(mode.querySelector('[data-picker-label]')!, 125, 125);
    box(bar.querySelector('[data-trail]')!, 84 + 142); box(model, 142); box(model.querySelector('[data-picker-label]')!, 56, 56);
    measureToolbar(bar);
    // Room beside the chips: 650 - (36 + 84); the chips need 315. Counted twice (old) they did not fit and the model lost its name.
    expect((model as HTMLElement).dataset.iconOnly).toBeUndefined();
    bar.remove();
  });
});

describe('ticket 1573: the account chip gives way to its mark and percent, then to its mark', () => {
  /** A toolbar of the account chip (mark 20, name 60, " left · 4d" 50, "74%" 30, chevron 16) and the model chip (mark 20, name 90). Widths follow what is displayed. */
  const build = (content: number) => {
    const bar = document.createElement('div');
    bar.innerHTML = '<div data-trail><button data-picker="account"><i></i><span data-picker-label></span><span data-account-figure>74%<span data-picker-extra></span></span><b></b></button>'
      + '<button data-picker="model"><i></i><span data-picker-label></span><b></b></button><div data-actions></div></div>';
    document.body.append(bar);
    const shown = (el: Element | null) => (el && (el as HTMLElement).style.display !== 'none' ? 1 : 0);
    const account = bar.querySelector<HTMLElement>('[data-picker=account]')!;
    const model = bar.querySelector<HTMLElement>('[data-picker=model]')!;
    const wAccount = () => 20 + 16 + shown(account.querySelector('[data-picker-label]')) * 60 + shown(account.querySelector('[data-account-figure]')) * (30 + shown(account.querySelector('[data-picker-extra]')) * 50);
    account.getBoundingClientRect = () => ({ width: wAccount() }) as DOMRect;
    account.querySelector<HTMLElement>('[data-picker-label]')!.getBoundingClientRect = () => ({ width: shown(account.querySelector('[data-picker-label]')) * 60 }) as DOMRect;
    Object.defineProperty(account.querySelector('[data-picker-label]')!, 'scrollWidth', { value: 60 });
    model.getBoundingClientRect = () => ({ width: 126 }) as DOMRect;
    model.querySelector<HTMLElement>('[data-picker-label]')!.getBoundingClientRect = () => ({ width: 90 }) as DOMRect;
    Object.defineProperty(model.querySelector('[data-picker-label]')!, 'scrollWidth', { value: 90 });
    bar.querySelector<HTMLElement>('[data-actions]')!.getBoundingClientRect = () => ({ width: 40 }) as DOMRect;
    const trail = bar.querySelector<HTMLElement>('[data-trail]')!;
    trail.getBoundingClientRect = () => ({ width: wAccount() + 126 + 40 }) as DOMRect;
    Object.defineProperty(bar, 'clientWidth', { value: content });
    Object.defineProperty(bar, 'scrollWidth', { get: () => wAccount() + 126 + 40 + 8 });
    Object.defineProperty(trail, 'clientWidth', { value: content });
    Object.defineProperty(trail, 'scrollWidth', { get: () => wAccount() + 126 + 40 + 8 });
    measureToolbar(bar);
    const out = { account, label: account.querySelector<HTMLElement>('[data-picker-label]')!, extra: account.querySelector<HTMLElement>('[data-picker-extra]')!, figure: account.querySelector<HTMLElement>('[data-account-figure]')!, model };
    return { ...out, done: () => bar.remove() };
  };
  it('roomy: name, percent and time all show', () => {
    const t = build(500);
    expect(t.account.dataset.iconOnly).toBeUndefined();
    expect(t.extra.style.display).toBe('');
    t.done();
  });
  it('short on room: the name and the words give way first (mark and percent stay)', () => {
    const t = build(300); // full is 20+16+60+80 + 126 + 40 + 8 = 350; without name and words 20+16+30 + 126 + 48 = 240
    expect(t.account.dataset.iconOnly).toBe('true');
    expect(t.label.style.display).toBe('none');
    expect(t.extra.style.display).toBe('none');
    expect(t.figure.style.display).toBe('');
    expect(t.model.dataset.iconOnly).toBeUndefined(); // the account gives way before the model chip loses its name
    t.done();
  });
  it('shorter still: only the mark is left', () => {
    const t = build(200);
    expect(t.account.dataset.iconOnly).toBe('mark');
    expect(t.figure.style.display).toBe('none');
    t.done();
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
  it('ticket 1707: "+" and the mode at the left; the one model word, the mic and Send at the right; every chip stays', () => {
    renderWithIdx(<Composer />, { state });
    const row = screen.getByRole('group', { name: 'Message options' });
    const group = screen.getByRole('group', { name: 'Chat settings' });
    expect(Array.from(group.querySelectorAll('[data-picker]')).map((e) => (e as HTMLElement).dataset.picker)).toEqual(['mode']);
    const trail = row.querySelector('[data-trail]')!;
    expect(Array.from(trail.querySelectorAll('[data-picker]')).map((e) => (e as HTMLElement).dataset.picker)).toEqual(['model', 'all']); // ticket 1953: one word ('model' is the hidden carrier of the ⌥P key)
    expect(row.querySelector('[data-lead] [data-plus]')).not.toBeNull();
    // The sliders chip left the row: its settings are in the "+" menu.
    expect(screen.queryByTestId('chat-settings-chip')).toBeNull();
    expect(row).toHaveClass('flex-nowrap');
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
