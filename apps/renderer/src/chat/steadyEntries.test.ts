import { describe, expect, it } from 'vitest';
import type { MenuEntry } from '../ui';
import { steadyWhileOpen } from './steadyEntries';

const row = (id: string): MenuEntry => ({ kind: 'item', id, label: id, onSelect: () => undefined });
const show = (l: MenuEntry[]) => l.map((e) => `${e.id}${e.kind === 'item' && e.disabled ? ' (off)' : ''}`).join(' ');

describe('an open chat menu', () => {
  it('never moves a row: late ones come last in the order they came, one that ended is dimmed, and closing forgets', () => {
    const ref = { current: null };
    expect(show(steadyWhileOpen(ref, true, () => ['pin', 'stop', 'archive'].map(row)))).toBe('pin stop archive');
    expect(show(steadyWhileOpen(ref, true, () => ['pin', 'find', 'stop', 'archive'].map(row)))).toBe('pin stop archive find');
    expect(show(steadyWhileOpen(ref, true, () => ['pin', 'unread', 'find', 'archive'].map(row)))).toBe('pin stop (off) archive find unread');
    expect(steadyWhileOpen(ref, false, () => [row('x')])).toEqual([]);
    expect(show(steadyWhileOpen(ref, true, () => ['pin', 'unread', 'archive'].map(row)))).toBe('pin unread archive');
  });
});
