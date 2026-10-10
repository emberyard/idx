import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildProjectMenu, windowLabel } from './project-menu';

const sub = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => items[0]!.submenu as MenuItemConstructorOptions[];
const click = (item: MenuItemConstructorOptions | undefined): void => { (item?.click as (() => void) | undefined)?.(); };

describe('buildProjectMenu', () => {
  it('lists other windows then New Window', () => {
    const move = vi.fn();
    const items = sub(buildProjectMenu({ currentWindowId: 'w1', windows: [{ id: 'w1', label: 'Window 1' }, { id: 'w2', label: 'Window 2 — B' }], projectCountInCurrent: 2, move }));
    expect(items.map((i) => i.label ?? i.type)).toEqual(['Window 2 — B', 'separator', 'New Window']);
    click(items[0]);
    click(items[2]);
    expect(move.mock.calls).toEqual([['w2'], ['new']]);
  });
  it('disables New Window for a sole project', () => {
    const items = sub(buildProjectMenu({ currentWindowId: 'w1', windows: [{ id: 'w1', label: 'Window 1' }], projectCountInCurrent: 1, move: () => {} }));
    expect(items).toEqual([expect.objectContaining({ label: 'New Window', enabled: false })]);
  });
  it('labels windows by their projects', () => {
    expect(windowLabel(0, ['A', 'B'])).toBe('Window 1 — A, B');
    expect(windowLabel(1, ['A', 'B', 'C', 'D'])).toBe('Window 2 — A, B, C…');
    expect(windowLabel(2, [])).toBe('Window 3');
  });
});
