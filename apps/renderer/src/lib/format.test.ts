import { expect, it } from 'vitest';
import { formatAge, formatDuration, formatShortcut } from './format';

it('formats durations like the transcript fold', () => {
  expect(formatDuration(11_000)).toBe('11s');
  expect(formatDuration(192_000)).toBe('3m 12s');
  expect(formatDuration(3_840_000)).toBe('1h 4m');
});
it('formats ages compactly', () => {
  expect(formatAge(20_000)).toBe('now');
  expect(formatAge(5 * 60_000)).toBe('5m');
  expect(formatAge(2 * 3_600_000)).toBe('2h');
  expect(formatAge(3 * 86_400_000)).toBe('3d');
});
it('renders mac shortcut glyphs', () => {
  expect(formatShortcut('mod+shift+u')).toBe('⌘⇧U');
  expect(formatShortcut('mod+,')).toBe('⌘,');
  expect(formatShortcut('mod+1…9')).toBe('⌘1…9');
  expect(formatShortcut('1')).toBe('1');
});

it('encodes preview urls per path segment', async () => {
  const { fileUrl } = await import('./fileUrl');
  expect(fileUrl('/Users/r/a b#1.png')).toBe('idx-file://local/Users/r/a%20b%231.png');
});
