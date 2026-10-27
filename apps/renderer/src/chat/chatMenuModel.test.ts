import { describe, expect, it } from 'vitest';
import type { MenuEntry } from '../ui';
import { tidyChatMenu } from './chatMenuModel';

const item = (id: string, o: Partial<Extract<MenuEntry, { kind: 'item' }>> = {}): MenuEntry => ({ kind: 'item', id, label: id, onSelect: () => undefined, ...o });
const sep = (id: string): MenuEntry => ({ kind: 'separator', id });
const ids = (l: MenuEntry[]) => l.map((e) => (e.kind === 'separator' ? '|' : e.id));

describe('tidyChatMenu (ticket 632)', () => {
  it('drops rows that cannot work, groups destructive rows last, and never doubles or dangles a separator', () => {
    const out = tidyChatMenu([item('rename'), item('fork', { disabled: true, description: 'Fork works in Claude chats only' }), item('stop', { destructive: true }), sep('a'), sep('b'), item('copy'), item('archive', { destructive: true }), sep('c')]);
    expect(ids(out)).toEqual(['rename', '|', 'copy', '|', 'stop', 'archive']);
  });
  it('a submenu keeps only its working rows and goes when none is left', () => {
    const out = tidyChatMenu([item('copy', { submenu: [item('sel', { disabled: true }), item('all')] }), item('mcp', { submenu: [item('x', { disabled: true })] })]);
    expect(ids(out)).toEqual(['copy']);
    expect(ids((out[0] as Extract<MenuEntry, { kind: 'item' }>).submenu!)).toEqual(['all']);
  });
});
