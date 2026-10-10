import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MenuCommand } from '../host/preload';
import { getPreloadMock as pm } from '../test/preloadMock';
import { matchProjectDigit, matchShortcut, SHORTCUTS, shortcutForMenuCommand, useShortcuts } from './shortcuts';

const ev = (key: string, mods: Partial<Record<'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey', boolean>> = {}) =>
  ({ key, metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...mods });

it('matches modifier combos exactly', () => {
  expect(matchShortcut(ev('k', { metaKey: true }), 'mod+k')).toBe(true);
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
it('declares the spec keyboard map', () => {
  const byId = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.keys]));
  expect(byId).toMatchObject({ palette: 'mod+k', 'attention.next': 'mod+shift+u', 'session.new': 'mod+t', 'session.close': 'mod+w', 'settings.open': 'mod+,', 'composer.pasteScreenshot': 'mod+shift+v' });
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
  expect(shortcutForMenuCommand('open-project')).toBeNull();
});
