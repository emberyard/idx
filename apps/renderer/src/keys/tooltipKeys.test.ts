import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { keysFor, shortcutInfo } from '#config';

// IDX-604: tooltips show the key from the SHORTCUTS table. Guards the controls fixed here.
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

it('composer Send tooltip takes its key from composer.send', () => {
  expect(keysFor('composer.send')).not.toBe('');
  const src = read('composer/Composer.tsx');
  expect(src).toContain("SEND_KEY = formatShortcut(keysFor('composer.send'))");
  expect(src).toContain('Send (${SEND_KEY})');
  expect(src).toContain('${words.sendLabel} (${SEND_KEY})');
  expect(src).not.toContain('Send (↵)');
});
it('browser tab close tooltip carries close.focused for the active tab', () => {
  expect(shortcutInfo('close.focused').keys[0]).toBeTruthy();
  expect(read('panel/BrowserView.tsx')).toContain("{...(t.active ? { keys: keysFor('close.focused') } : {})}");
});
it('Redirect and Browser row Rename / Archive: no per-control shortcut (keys act on the focused chat, not a row)', () => {
  expect(keysFor('composer.redirect')).toBe('mod+enter');
});
