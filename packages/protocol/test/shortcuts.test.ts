import { describe, expect, it } from 'vitest';
import { keysFor, projectSlotKeys, SHORTCUTS, shortcutAccelerator, shortcutInfo } from '../src/config.js';

describe('SHORTCUTS (IDX-20 single source of truth)', () => {
  it('ids are unique and every row has keys, a label and a scope', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SHORTCUTS) {
      expect(s.keys.length).toBeGreaterThan(0);
      expect(s.label.length).toBeGreaterThan(0);
    }
  });
  it('no two app keys share a combo', () => {
    const combos = SHORTCUTS.filter((s) => s.scope === 'app').flatMap((s) => s.keys);
    expect(new Set(combos).size).toBe(combos.length);
  });
  it('a menu command implies a menu item with a label', () => {
    for (const s of SHORTCUTS) {
      if (!('command' in s)) continue;
      expect('menu' in s, s.id).toBe(true);
      expect('menuLabel' in s, s.id).toBe(true);
    }
  });
  it('covers the composer, permission-card, palette and find-bar keys (spec §9, IDX-30)', () => {
    const scopes = new Set(SHORTCUTS.map((s) => s.scope));
    expect([...scopes].sort()).toEqual(['app', 'browser', 'composer', 'find', 'palette', 'permission']);
    expect(shortcutInfo('transcript.find').keys).toEqual(['mod+f']);
    expect([shortcutInfo('session.prev').keys, shortcutInfo('session.next').keys]).toEqual([['mod+alt+up'], ['mod+alt+down']]);
    expect(shortcutInfo('composer.redirect').keys).toEqual(['mod+enter']);
    expect(SHORTCUTS.filter((s) => s.scope === 'permission').flatMap((s) => s.keys)).toEqual(['1', '2', '3']);
  });
  it('declares the spec keyboard map', () => {
    expect(shortcutInfo('palette').keys).toEqual(['mod+k']);
    expect(shortcutInfo('composer.pasteScreenshot').keys).toEqual(['mod+shift+v']);
    expect(shortcutInfo('attention.next').keys).toEqual(['mod+shift+u']);
  });
  it('keysFor / projectSlotKeys read the table', () => {
    expect(keysFor('palette')).toBe('mod+k');
    expect(projectSlotKeys(3)).toBe('mod+3');
    expect(shortcutAccelerator(projectSlotKeys(9))).toBe('Cmd+9');
  });
  it('converts combos to Electron accelerators', () => {
    expect(shortcutAccelerator('mod+k')).toBe('Cmd+K');
    expect(shortcutAccelerator('mod+shift+u')).toBe('Cmd+Shift+U');
    expect(shortcutAccelerator('mod+,')).toBe('Cmd+,');
    expect(shortcutAccelerator('mod+alt+shift+v')).toBe('Cmd+Alt+Shift+V');
    expect(shortcutAccelerator('mod+.')).toBe('Cmd+.');
    expect(shortcutAccelerator('mod+shift+[')).toBe('Cmd+Shift+[');
  });
});

describe('session and transcript keys (IDX-22)', () => {
  it('are app keys with Chat menu items', () => {
    for (const id of ['session.rename', 'session.fork', 'answer.copy', 'session.copyTranscript', 'transcript.jumpLatest'] as const) {
      const s = shortcutInfo(id);
      expect(s.scope, id).toBe('app');
      expect(s.menu, id).toBe('chat');
      expect(s.command, id).toBeTruthy();
    }
    expect(shortcutInfo('answer.copy').keys).toEqual(['mod+shift+c']);
  });
  it('Archive Session is ⌘⇧⌫ in the Chat menu (IDX-21)', () => {
    const s = shortcutInfo('session.archive');
    expect(s).toMatchObject({ keys: ['mod+shift+backspace'], scope: 'app', menu: 'chat', command: 'archive-session' });
    expect(shortcutAccelerator('mod+shift+backspace')).toBe('Cmd+Shift+Backspace');
  });
});
