import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MenuCommand } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { hitShortcut, matchProjectDigit, matchSessionDigit, matchShortcut, SHORTCUTS, shortcutForMenuCommand, useShortcuts } from './shortcuts';

const ev = (key: string, mods: Partial<Record<'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey', boolean>> = {}) =>
  ({ key, metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...mods });

it('matches modifier combos exactly', () => {
  expect(matchShortcut(ev('k', { metaKey: true }), 'mod+k')).toBe(true);
  expect(matchShortcut(ev('k', { ctrlKey: true }), 'mod+k', 'linux')).toBe(true);
  expect(matchShortcut(ev('k', { metaKey: true }), 'mod+k', 'linux')).toBe(false);
  expect(matchProjectDigit(ev('1', { ctrlKey: true }), 'win32')).toBe(0);
  expect(matchShortcut(ev('K', { metaKey: true, shiftKey: true }), 'mod+k')).toBe(false);
  expect(matchShortcut(ev('U', { metaKey: true, shiftKey: true }), 'mod+shift+u')).toBe(true);
  expect(matchShortcut(ev(',', { metaKey: true }), 'mod+,')).toBe(true);
});
it('maps ⌘1–9 to indices', () => {
  expect(matchProjectDigit(ev('1', { metaKey: true }))).toBe(0);
  expect(matchProjectDigit(ev('9', { metaKey: true }))).toBe(8);
  expect(matchProjectDigit(ev('0', { metaKey: true }))).toBeNull();
  expect(matchProjectDigit(ev('1'))).toBeNull();
});
it('maps ⌥⌘1–9 to chat indices, including when Option remaps the character', () => {
  expect(matchSessionDigit(ev('1', { metaKey: true, altKey: true }))).toBe(0);
  expect(matchSessionDigit({ ...ev('¡', { metaKey: true, altKey: true }), code: 'Digit1' })).toBe(0);
  expect(matchSessionDigit(ev('1', { ctrlKey: true, altKey: true }), 'linux')).toBe(0);
  expect(matchSessionDigit(ev('1', { metaKey: true }))).toBeNull();
  expect(matchSessionDigit(ev('1', { metaKey: true, altKey: true, shiftKey: true }))).toBeNull();
  expect(hitShortcut({ ...ev('¡', { metaKey: true, altKey: true }), code: 'Digit1' }, 'session.switch')).toBe(false);
  expect(matchShortcut({ ...ev('u', { metaKey: true, altKey: true }), code: 'KeyU' }, 'mod+alt+u')).toBe(true);
});
it('declares the spec keyboard map', () => {
  const byId = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.keys[0]]));
  expect(byId).toMatchObject({ 'chat.new': 'mod+n', palette: 'mod+k', 'attention.next': 'mod+shift+u', 'session.new': 'mod+t', 'close.focused': 'mod+w', 'settings.open': 'mod+,', 'composer.pasteScreenshot': 'mod+shift+v' });
});
it('⌘N fires New chat (keyboard and the native File › New Chat menu item); ⌘T stays New session', () => {
  let fire: (c: MenuCommand) => void = () => {};
  vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
  const chat = vi.fn();
  const session = vi.fn();
  function H() { useShortcuts({ 'chat.new': chat, 'session.new': session }); return null; }
  render(<H />);
  fireEvent.keyDown(window, { key: 'n', metaKey: true });
  fireEvent.keyDown(window, { key: 'N', metaKey: true, shiftKey: true });
  expect(chat).toHaveBeenCalledOnce();
  fire('new-chat');
  expect(chat).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(window, { key: 't', metaKey: true });
  fire('new-session');
  expect(session).toHaveBeenCalledTimes(2);
  expect(shortcutForMenuCommand('new-chat')).toEqual({ id: 'chat.new' });
});
it('dispatches handlers from window keydown', () => {
  const palette = vi.fn();
  const sw = vi.fn();
  function H() { useShortcuts({ palette, 'project.switch': sw }); return null; }
  render(<H />);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  fireEvent.keyDown(window, { key: '3', metaKey: true });
  expect(palette).toHaveBeenCalledOnce();
  expect(sw).toHaveBeenCalledWith(2);
});

it('routes native menu commands to the same handlers', () => {
  let fire: (c: MenuCommand) => void = () => {};
  vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { fire = cb; return () => {}; });
  const palette = vi.fn();
  const sw = vi.fn();
  function Probe() {
    useShortcuts({ palette, 'project.switch': sw });
    return null;
  }
  render(<Probe />);
  fire('command-palette');
  fire('select-project-3');
  expect(palette).toHaveBeenCalledOnce();
  expect(sw).toHaveBeenCalledWith(2);
  expect(shortcutForMenuCommand('open-project')).toEqual({ id: 'project.open' });
  expect(shortcutForMenuCommand('select-session-3')).toEqual({ id: 'session.switch', index: 2 });
  expect(shortcutForMenuCommand('prev-needs-you')).toEqual({ id: 'attention.prev' });
});
it('⌥⌘3 fires Switch to chat, and the digit survives Option remapping', () => {
  const sw = vi.fn();
  function H() { useShortcuts({ 'session.switch': sw }); return null; }
  render(<H />);
  fireEvent.keyDown(window, { key: '¡', code: 'Digit3', metaKey: true, altKey: true });
  expect(sw).toHaveBeenCalledWith(2);
});

it('the View menu ⌘J item reaches the panel handler', () => {
  expect(shortcutForMenuCommand('toggle-panel')).toEqual({ id: 'panel.toggle' });
});
