import { describe, expect, it } from 'vitest';
import { findLastScreenshot, parseScreencaptureLocation, pickNewestScreenshot, type DirEntry } from './screenshots';

const NOW = 1_000_000_000_000;
const H = 3_600_000;
const e = (name: string, ageMs: number, isFile = true): DirEntry => ({ name, mtimeMs: NOW - ageMs, isFile });

describe('pickNewestScreenshot', () => {
  it('returns the newest image file within the window, by mtime', () => {
    expect(pickNewestScreenshot([e('a.png', 3 * H), e('b.JPG', 1 * H), e('c.webp', 2 * H)], NOW, 24 * H)).toBe('b.JPG');
  });
  it('ignores non-images, directories, hidden temp files and anything older than the window', () => {
    expect(pickNewestScreenshot([e('notes.txt', 1), e('dir.png', 1, false), e('.tmp.png', 1), e('old.png', 25 * H)], NOW, 24 * H)).toBeNull();
  });
  it('null for an empty folder', () => {
    expect(pickNewestScreenshot([], NOW, 24 * H)).toBeNull();
  });
});

describe('parseScreencaptureLocation', () => {
  it('trims and expands ~', () => {
    expect(parseScreencaptureLocation('~/Pictures/Shots\n', '/Users/r')).toBe('/Users/r/Pictures/Shots');
    expect(parseScreencaptureLocation('/Volumes/x/caps \n', '/Users/r')).toBe('/Volumes/x/caps');
  });
  it('null for empty output', () => {
    expect(parseScreencaptureLocation('  \n', '/Users/r')).toBeNull();
  });
});

describe('findLastScreenshot', () => {
  it('uses the configured folder and returns an absolute path', async () => {
    const listed: string[] = [];
    const got = await findLastScreenshot({
      readLocation: async () => '/caps', home: '/Users/r', now: () => NOW, maxAgeMs: 24 * H,
      list: async (dir) => { listed.push(dir); return [e('Screenshot 1.png', H)]; },
    });
    expect(listed).toEqual(['/caps']);
    expect(got).toBe('/caps/Screenshot 1.png');
  });
  it('falls back to ~/Desktop when the default is unset or unreadable', async () => {
    const listed: string[] = [];
    await findLastScreenshot({
      readLocation: async () => null, home: '/Users/r', now: () => NOW, maxAgeMs: 24 * H,
      list: async (dir) => { listed.push(dir); throw new Error('ENOENT'); },
    });
    expect(listed).toEqual(['/Users/r/Desktop']);
  });
  it('null (not a throw) when the folder cannot be listed', async () => {
    expect(await findLastScreenshot({
      readLocation: async () => '/gone', home: '/h', now: () => NOW, maxAgeMs: H,
      list: async () => { throw new Error('ENOENT'); },
    })).toBeNull();
  });
});
