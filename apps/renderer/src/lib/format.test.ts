import { describe, expect, it } from 'vitest';
import { formatAge, formatDuration, formatShortcut, plural, pluralWord } from './format';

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
  expect(formatAge(29 * 86_400_000)).toBe('29d');
  expect(formatAge(45 * 86_400_000)).toBe('1mo');
  expect(formatAge(200 * 86_400_000)).toBe('6mo');
  expect(formatAge(366 * 86_400_000)).toBe('1y');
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

describe('plural (ticket 76)', () => {
  it('singular for exactly one, regular and -es/-ies plurals otherwise', () => {
    expect(plural(1, 'step')).toBe('1 step');
    expect(plural(0, 'step')).toBe('0 steps');
    expect(plural(3, 'chat')).toBe('3 chats');
    expect(plural(2, 'match')).toBe('2 matches');
    expect(plural(2, 'entry')).toBe('2 entries');
    expect(plural(2, 'day')).toBe('2 days');
  });
  it('takes an explicit plural and groups thousands', () => {
    expect(plural(2, 'more line', 'more lines')).toBe('2 more lines');
    expect(plural(1, 'more line', 'more lines')).toBe('1 more line');
    expect(plural(1500, 'file')).toBe(`${(1500).toLocaleString()} files`);
  });
  it('pluralWord', () => {
    expect(pluralWord('project')).toBe('projects');
    expect(pluralWord('box')).toBe('boxes');
  });
});
