import { describe, expect, it } from 'vitest';
import { RECALL } from '#config';
import { whenText, whereText } from './pastChat';

const age = (ms: number): string => `${Math.round(ms / 3_600_000)}h`;
const NOW = 1_800_000_000_000;

describe('IDX-1183: a past chat shows what the host has and "not recorded" where it has nothing (Cursor keeps no folder and no start time)', () => {
  it('both times known: started and last', () => {
    expect(whenText({ startedAt: NOW - 3_600_000, updatedAt: NOW - 7_200_000 }, NOW, age)).toBe(RECALL.page.started('1h', '2h'));
  });
  it('no start time (0): the last change is still shown, and the start is said to be not recorded, never an age from 1970', () => {
    const t = whenText({ startedAt: 0, updatedAt: NOW - 7_200_000 }, NOW, age);
    expect(t).toBe(RECALL.page.startedNone('2h'));
    expect(t).toContain('not recorded');
  });
  it('no time at all', () => {
    expect(whenText({ startedAt: 0, updatedAt: 0 }, NOW, age)).toBe(RECALL.page.timeNone);
  });
  it('the place: project, else folder, else "Folder not recorded"', () => {
    const short = (p: string): string => `…${p.slice(-4)}`;
    expect(whereText('idx', '/a/b', short)).toBe('idx');
    expect(whereText(undefined, '/a/bcde', short)).toBe('…bcde');
    expect(whereText(undefined, '', short)).toBe('Folder not recorded');
  });
});
