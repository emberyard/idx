import { describe, expect, it, jest } from '@jest/globals';

// This package has no Node typings (React Native types only): the Node calls are typed by hand.
declare const __dirname: string;
const fs = jest.requireActual('node:fs') as { readFileSync: (p: string) => Uint8Array & { readUInt32BE: (o: number) => number; includes: (s: string) => boolean }; readFileSync2?: never };
const path = jest.requireActual('node:path') as { resolve: (...p: string[]) => string };
const read = (p: string) => fs.readFileSync(p);
const readText = (p: string): string => (fs.readFileSync(p) as unknown as { toString: (e: string) => string }).toString('utf8');

/**
 * IDX-1113: the owner saw a cropped icon with white borders. The stable icon pointed at the desktop's `icon-master.png`: a
 * pre-rounded tile with a transparent margin and an alpha channel. iOS draws its own rounded mask and fills a transparent margin
 * with white. Every iPhone icon must be 1024x1024, full bleed, with no alpha channel (not even a tRNS chunk).
 */
function check(file: string) {
  const b = read(file);
  expect(b.readUInt32BE(0)).toBe(0x89504e47); // PNG signature
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const colorType = b[25]!; // 2 = RGB, 6 = RGBA, 4 = grey + alpha, 3 = palette, 0 = grey
  const hasTrns = b.includes('tRNS');
  return { width, height, colorType, hasTrns };
}

describe('iPhone app icons', () => {
  const app = path.resolve(__dirname, '..');
  const stable = JSON.parse(readText(path.resolve(app, 'app.json'))).expo.icon as string;
  const nightly = /icon: '([^']+)'/.exec(readText(path.resolve(app, 'app.config.js')))![1]!;
  for (const [name, rel] of [['stable', stable], ['nightly', nightly]] as const) {
    it(`${name} icon is 1024x1024 with no alpha channel`, () => {
      const r = check(path.resolve(app, rel));
      expect(r.width).toBe(1024);
      expect(r.height).toBe(1024);
      expect([0, 2]).toContain(r.colorType);
      expect(r.hasTrns).toBe(false);
    });
  }
  it('stable does not use the desktop tile, which has a transparent margin', () => {
    expect(stable).not.toContain('icon-master');
  });
});
