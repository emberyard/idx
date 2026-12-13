import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { TRAY_GLYPH } from './tray-glyph';

function decode(b64: string): { width: number; height: number; colorType: number; rgba: Buffer } {
  const b = Buffer.from(b64, 'base64');
  expect(b.readUInt32BE(0)).toBe(0x89504e47);
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const colorType = b[25]!;
  let off = 8;
  const idat: Buffer[] = [];
  while (off < b.length) {
    const len = b.readUInt32BE(off);
    const type = b.subarray(off + 4, off + 8).toString('latin1');
    if (type === 'IDAT') idat.push(b.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  return { width, height, colorType, rgba: inflateSync(Buffer.concat(idat)) };
}

describe('menu-bar glyph (IDX-1712)', () => {
  it('1x is 18 px and 2x is 36 px, both with an alpha channel', () => {
    const one = decode(TRAY_GLYPH.png1x);
    const two = decode(TRAY_GLYPH.png2x);
    expect([one.width, one.height]).toEqual([TRAY_GLYPH.points, TRAY_GLYPH.points]);
    expect([two.width, two.height]).toEqual([TRAY_GLYPH.points * 2, TRAY_GLYPH.points * 2]);
    expect(one.colorType).toBe(6);
    expect(two.colorType).toBe(6);
  });

  it('is a template image: every visible pixel is black (macOS tints it), and something is drawn', () => {
    for (const png of [TRAY_GLYPH.png1x, TRAY_GLYPH.png2x]) {
      const { width, height, rgba: raw } = decode(png);
      const bpp = 4;
      const stride = width * bpp;
      const px = Buffer.alloc(stride * height);
      for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)]!;
        for (let i = 0; i < stride; i++) {
          const x = raw[y * (stride + 1) + 1 + i]!;
          const a = i >= bpp ? px[y * stride + i - bpp]! : 0;
          const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
          const c = i >= bpp && y > 0 ? px[(y - 1) * stride + i - bpp]! : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          px[y * stride + i] = (x + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth)) & 255;
        }
      }
      let drawn = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3]! > 0) { drawn++; expect([px[i], px[i + 1], px[i + 2]]).toEqual([0, 0, 0]); }
      }
      expect(drawn).toBeGreaterThan(20);
    }
  });
});
