import { describe, expect, it } from 'vitest';
import { ICON_ORDER, iconOnlyRoles, type PickerBox } from './toolbarFit';

// IDX-632 (C1): a chip shows its full label or only its icon; the order they give up their word is fixed.
const chip = (role: PickerBox['role'], natural: number, chrome = 40): Pick<PickerBox, 'role' | 'chip' | 'label' | 'natural'> => ({ role, chip: chrome + natural, label: natural, natural });
const ROW = [chip('profile', 60), chip('model', 90), chip('effort', 100), chip('mode', 80), chip('settings', 50)];
const full = ROW.reduce((s, p) => s + p.chip, 0) + 4 * 4;

describe('iconOnlyRoles', () => {
  it('keeps every label while they all fit beside the actions', () => {
    expect(iconOnlyRoles(ROW, full + 100, [90], 4).size).toBe(0);
  });
  it('an unmeasured toolbar changes nothing', () => {
    expect(iconOnlyRoles(ROW, 0, [90], 4).size).toBe(0);
  });
  it('gives up words in order: Effort, Account, Chat settings, CLI, Model, Mode', () => {
    expect(ICON_ORDER).toEqual(['effort', 'account', 'settings', 'profile', 'model', 'mode']);
    const aside = [90];
    const room = (n: number) => full + 4 + 90 - n; // content that is `n` px short of holding everything
    expect([...iconOnlyRoles(ROW, room(10), aside, 4)]).toEqual(['effort']);
    expect([...iconOnlyRoles(ROW, room(101), aside, 4)]).toEqual(['effort', 'settings']);
    expect([...iconOnlyRoles(ROW, room(151), aside, 4)]).toEqual(['effort', 'settings', 'profile']);
    expect([...iconOnlyRoles(ROW, room(241), aside, 4)]).toEqual(['effort', 'settings', 'profile', 'model']);
  });
  it('never leaves a label that does not fit: the widths that remain always fit the room', () => {
    for (let content = 300; content <= 800; content += 7) {
      const out = iconOnlyRoles(ROW, content, [90], 4);
      const total = ROW.reduce((s, p) => s + p.chip - (out.has(p.role) ? p.natural : 0), 0) + 16;
      const iconsAll = ROW.reduce((s, p) => s + p.chip - p.natural, 0) + 16;
      const room = iconsAll <= content - 94 ? content - 94 : content;
      expect(total <= room || out.size === ICON_ORDER.length).toBe(true);
    }
  });
  it('when even icons cannot sit beside the actions, the group gets the whole row (the actions wrap)', () => {
    const out = iconOnlyRoles(ROW, 300, [250], 4);
    const total = ROW.reduce((s, p) => s + p.chip - (out.has(p.role) ? p.natural : 0), 0) + 16;
    expect(total).toBeLessThanOrEqual(300);
  });
  it('a chip with no label (a started chat CLI, Effort at default) is not counted twice', () => {
    const bare = ROW.map((p) => (p.role === 'profile' || p.role === 'effort' ? { ...p, label: 0, natural: 0, chip: 40 } : p));
    expect(iconOnlyRoles(bare, 700, [90], 4).size).toBe(0);
  });
});
