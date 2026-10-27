import { describe, expect, it } from 'vitest';
import type { MenuEntry } from './DropdownMenu';
import { findMenuEntry, menuModel, topRows } from './menuModel';

const item = (id: string, o: Partial<Extract<MenuEntry, { kind: 'item' }>> = {}): MenuEntry => ({ kind: 'item', id, label: id, onSelect: () => undefined, ...o });
const sep = (id: string): MenuEntry => ({ kind: 'separator', id });

describe('ticket 639: menuModel, the rules of every action menu', () => {
  it('leaves out rows that cannot work and submenus left empty; separators never lead, double or dangle', () => {
    const out = menuModel([sep('a'), item('x'), sep('b'), item('dim', { disabled: true }), sep('c'), item('group', { submenu: [item('only-dim', { disabled: true })] }), item('y'), sep('d')]);
    expect(out.map((e) => e.id)).toEqual(['x', 'b', 'y']);
    expect(topRows(out)).toBe(2);
  });
  it('one line per row: a description becomes the tooltip, in submenus too', () => {
    const out = menuModel([item('a', { description: 'why' }), item('g', { submenu: [item('b', { description: 'deep' })] })]);
    expect(findMenuEntry(out, 'a')).toMatchObject({ tooltip: 'why' });
    expect(findMenuEntry(out, 'a')).not.toHaveProperty('description');
    expect(findMenuEntry(out, 'b')).toMatchObject({ tooltip: 'deep' });
  });
});
