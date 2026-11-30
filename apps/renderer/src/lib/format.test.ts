import { describe, expect, it } from 'vitest';
import { backupAge, compactTime, formatAge, formatDuration, formatElapsed, formatShortcut, joinSentences, plural, pluralWord } from './format';

it('formats durations like the transcript fold', () => {
  expect(formatDuration(11_000)).toBe('11s');
  expect(formatDuration(192_000)).toBe('3m 12s');
  expect(formatDuration(3_840_000)).toBe('1h 4m');
  expect(formatDuration(50 * 3_600_000)).toBe('2d 2h');
});
it('formats ages compactly', () => {
  expect(formatAge(0)).toBe('now');
  expect(backupAge(0)).toBe('just now');
  expect(backupAge(20_000)).toBe('just now');
  expect(backupAge(5 * 60_000)).toBe('5m ago');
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
  expect(formatShortcut('mod+shift+u', 'linux')).toBe('Ctrl+Shift+U');
  expect(formatShortcut('mod+,', 'win32')).toBe('Ctrl+,');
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

describe('IDX-411 compactTime', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).getTime();
  const NOW = at(2026, 9, 13, 10, 0); // Tue 13 Oct 2026 10:00 local
  it('today, yesterday, this week, this year, older', () => {
    expect(compactTime(at(2026, 9, 13, 8, 1), NOW)).toBe('Today 08:01');
    expect(compactTime(at(2026, 9, 12, 22, 10), NOW)).toBe('Yesterday 22:10');
    expect(compactTime(at(2026, 9, 9, 14, 20), NOW)).toBe('Fri 14:20');
    expect(compactTime(at(2026, 9, 1, 9, 0), NOW)).toBe('1 Oct');
    expect(compactTime(at(2025, 9, 12, 9, 0), NOW)).toBe('12 Oct 2025');
  });
  it('week edge: 6 days is a weekday, 7 days is a date', () => {
    expect(compactTime(at(2026, 9, 7, 9, 5), NOW)).toBe('Wed 09:05');
    expect(compactTime(at(2026, 9, 6, 9, 5), NOW)).toBe('6 Oct');
  });
  it('a time later today (clock skew) reads as today; midnight is 00:00', () => {
    expect(compactTime(at(2026, 9, 13, 23, 59), NOW)).toBe('Today 23:59');
    expect(compactTime(at(2026, 9, 13, 0, 0), NOW)).toBe('Today 00:00');
  });
  it('year boundary: late December seen in January is a dated older entry', () => {
    const jan = at(2027, 0, 2, 10, 0);
    expect(compactTime(at(2026, 11, 20, 9, 0), jan)).toBe('20 Dec 2026');
    expect(compactTime(at(2026, 11, 31, 23, 0), jan)).toBe('Thu 23:00');
  });
});

describe('formatElapsed (IDX-1179, polish R10)', () => {
  it('shows seconds only under ten minutes, then minutes only, then hours and days', () => {
    expect(formatElapsed(42_000)).toBe('42s');
    expect(formatElapsed(247_000)).toBe('4m 07s');
    expect(formatElapsed(9 * 60_000 + 59_000)).toBe('9m 59s');
    expect(formatElapsed(16 * 60_000 + 17_000)).toBe('16m');
    expect(formatElapsed(65 * 60_000)).toBe('1h 05m');
    expect(formatElapsed(51 * 3_600_000)).toBe('2d 3h');
    expect(formatElapsed(-5)).toBe('0s');
  });
});

describe('IDX-1408 joinSentences', () => {
  it('never doubles a full stop a phrase already has', () => {
    expect(joinSentences(['Model: Opus 5.5', 'Effort: High', 'Fixed for this chat. Start a new chat to use another agent.', 'Most capable'])).toBe('Model: Opus 5.5. Effort: High. Fixed for this chat. Start a new chat to use another agent. Most capable');
    expect(joinSentences(['Fast variant. 2x the price.', 'Next'])).toBe('Fast variant. 2x the price. Next');
    expect(joinSentences(['Is it ready?', 'Yes!', 'Then: ', 'go'])).toBe('Is it ready? Yes! Then: go');
    expect(joinSentences(['He said “done.”', 'Next'])).toBe('He said “done.” Next');
  });
  it('drops empty phrases and keeps a closing bracket that is not a sentence end', () => {
    expect(joinSentences([null, '', '  ', undefined, false, 'One', 'Claude (metered)', 'Two'])).toBe('One. Claude (metered). Two');
    expect(joinSentences([])).toBe('');
    expect(joinSentences(['Only'])).toBe('Only');
  });
});
