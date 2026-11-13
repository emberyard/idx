import { describe, expect, it } from 'vitest';
import { keysFor, projectSlotKeys, sessionSlotKeys, slotMenuLabel, SHORTCUT_GUIDE, SHORTCUT_GUIDE_GROUPS, type ShortcutGuideGroup, SHORTCUTS, shortcutAccelerator, shortcutCollisions, shortcutInfo, shortcutsInGuideGroup } from '../src/config.js';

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
    expect([...scopes].sort()).toEqual(['app', 'browser', 'composer', 'details', 'find', 'link', 'palette', 'permission', 'terminal']);
    expect(shortcutInfo('transcript.find').keys).toEqual(['mod+f']);
    expect([shortcutInfo('session.prev').keys, shortcutInfo('session.next').keys]).toEqual([['mod+alt+up'], ['mod+alt+down']]);
    expect(shortcutInfo('composer.redirect').keys).toEqual(['mod+enter']);
    // ticket 294: a focused link — Enter by the setting, ⌘↵ the other way.
    expect(SHORTCUTS.filter((s) => s.scope === 'link').flatMap((s) => s.keys)).toEqual(['enter', 'mod+enter']);
    expect(SHORTCUTS.filter((s) => s.scope === 'permission').flatMap((s) => s.keys)).toEqual(['1', '2', '3']);
  });
  it('declares the spec keyboard map', () => {
    expect(shortcutInfo('palette').keys).toEqual(['mod+k']);
    expect(shortcutInfo('composer.pasteScreenshot').keys).toEqual(['mod+shift+v']);
    expect(shortcutInfo('attention.next').keys).toEqual(['mod+shift+u']);
    expect(shortcutInfo('attention.prev').keys).toEqual(['mod+alt+u']);
    expect(shortcutInfo('session.switch').keys).toEqual(['mod+alt+1…9']);
  });
  it('keysFor / projectSlotKeys / sessionSlotKeys read the table', () => {
    expect(keysFor('palette')).toBe('mod+k');
    expect(projectSlotKeys(3)).toBe('mod+3');
    expect(shortcutAccelerator(projectSlotKeys(9))).toBe('Cmd+9');
    expect(sessionSlotKeys(3)).toBe('mod+alt+3');
    expect(shortcutAccelerator(sessionSlotKeys(1))).toBe('Cmd+Alt+1');
    expect(slotMenuLabel('project.switch', 3)).toBe('Project 3');
    expect(slotMenuLabel('session.switch', 9)).toBe('Chat 9');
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

describe('shortcuts guide (IDX-167)', () => {
  it('every SHORTCUTS row has a label, a scope and a guide row in a known group', () => {
    for (const s of SHORTCUTS) {
      expect(s.label.length, s.id).toBeGreaterThan(0);
      expect(s.scope, s.id).toBeTruthy();
      const g = SHORTCUT_GUIDE[s.id];
      expect(g, s.id).toBeDefined();
      expect(Object.keys(SHORTCUT_GUIDE_GROUPS), s.id).toContain(g.group);
    }
    // No guide row without a shortcut, and every shortcut is listed under exactly one group.
    expect(Object.keys(SHORTCUT_GUIDE).sort()).toEqual(SHORTCUTS.map((s) => s.id).sort());
    expect(Object.keys(SHORTCUT_GUIDE_GROUPS).flatMap((g) => shortcutsInGuideGroup(g as ShortcutGuideGroup)).length).toBe(SHORTCUTS.length);
  });
  it('⌘/ opens the guide from Help, and nothing else uses it', () => {
    expect(shortcutInfo('shortcuts.guide')).toMatchObject({ keys: ['mod+/'], menu: 'help', command: 'shortcuts-guide', scope: 'app' });
    expect(SHORTCUTS.filter((s) => (s.keys as readonly string[]).includes('mod+/')).map((s) => s.id)).toEqual(['shortcuts.guide']);
  });
  it('no IDX key collides with a macOS-wide key; the only shared chords are surface-specific (browser vs app)', () => {
    const all = SHORTCUTS.flatMap((s) => shortcutCollisions(s.id).map((c) => `${s.id}: ${c}`));
    expect(all.filter((c) => c.includes('macOS:'))).toEqual([]);
    for (const c of all) expect(c, c).toMatch(/Browser panel|elsewhere/);
  });
  it('the standard-on-a-Mac keys are the ones Mac users expect', () => {
    const std = SHORTCUTS.filter((s) => SHORTCUT_GUIDE[s.id].standard).map((s) => s.id);
    for (const id of ['settings.open', 'close.focused', 'tab.reopen', 'transcript.find', 'browser.address'] as const) expect(std).toContain(id);
    expect(shortcutInfo('settings.open').keys).toEqual(['mod+,']);
    expect(shortcutInfo('close.focused').keys).toEqual(['mod+w']);
    expect(shortcutInfo('browser.address').keys).toEqual(['mod+l']);
  });
});

describe('IDX-199 Send / Send now / Redirect keys', () => {
  it('three distinct composer keys: Enter, Ctrl+Enter (the claude CLI\'s own send-now key), Cmd+Enter', () => {
    expect(shortcutInfo('composer.send').keys).toEqual(['enter']);
    expect(shortcutInfo('composer.sendNow').keys).toEqual(['ctrl+enter']);
    expect(shortcutInfo('composer.redirect').keys).toEqual(['mod+enter']);
    const three = (['composer.send', 'composer.sendNow', 'composer.redirect'] as const).flatMap((id) => shortcutInfo(id).keys);
    expect(new Set(three).size).toBe(3);
    // Nothing else in the composer uses Ctrl+Enter.
    expect(SHORTCUTS.filter((s) => (s.keys as readonly string[]).includes('ctrl+enter')).map((s) => s.id)).toEqual(['composer.sendNow']);
  });
  it('each is listed in the guide under Chat, and named plainly', () => {
    for (const id of ['composer.send', 'composer.sendNow', 'composer.redirect'] as const) expect(SHORTCUT_GUIDE[id].group).toBe('chat');
    expect(shortcutInfo('composer.sendNow').label).toMatch(/^Send now/);
    expect(shortcutInfo('composer.redirect').label).toMatch(/^Redirect/);
    expect(shortcutInfo('composer.send').label).toMatch(/^Send/);
  });
});
