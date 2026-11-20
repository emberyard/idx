import { describe, expect, it } from '@jest/globals';

// The black-frame guard decodes a real PNG: a flat body is refused, a drawn one is kept.
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
// Node's own modules, loaded like the other native tests do (this package has no node types).
const { deflateSync } = require('node:zlib') as { deflateSync(b: any): any };
const { Buffer } = require('node:buffer') as { Buffer: any };
type Buffer = any;
const { bodyStats } = require('../scripts/png-frame.cjs') as { bodyStats: (b: any) => { min: number; max: number; blank: boolean } };

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, body: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
/** An RGBA PNG; `pixel(x, y)` gives [r,g,b]. `filter` is the PNG row filter used for every row (0 none, 1 sub, 2 up). */
function png(w: number, h: number, pixel: (x: number, y: number) => [number, number, number], filter = 0): Buffer {
  const rows: Buffer[] = [];
  const prev = Buffer.alloc(w * 4);
  let last = prev;
  for (let y = 0; y < h; y += 1) {
    const cur = Buffer.alloc(w * 4);
    for (let x = 0; x < w; x += 1) { const [r, g, b] = pixel(x, y); cur.set([r, g, b, 255], x * 4); }
    const out = Buffer.alloc(w * 4);
    for (let i = 0; i < cur.length; i += 1) {
      const a = i >= 4 ? cur[i - 4]! : 0;
      const up = last[i]!;
      out[i] = filter === 1 ? (cur[i]! - a) & 255 : filter === 2 ? (cur[i]! - up) & 255 : cur[i]!;
    }
    rows.push(Buffer.concat([Buffer.from([filter]), out]));
    last = cur;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

describe('bodyStats', () => {
  it('a pure black picture is blank, whichever row filter wrote it', () => {
    for (const f of [0, 1, 2]) expect(bodyStats(png(60, 120, () => [0, 0, 0], f)).blank).toBe(true);
  });
  it('a flat dark theme background with nothing on it is blank too', () => {
    expect(bodyStats(png(60, 120, () => [12, 12, 14])).blank).toBe(true);
  });
  it('a picture with text-like marks on a dark background is not blank', () => {
    const s = bodyStats(png(60, 120, (x, y) => (y > 40 && y < 50 && x > 10 && x < 40 ? [230, 230, 230] : [12, 12, 14]), 1));
    expect(s.blank).toBe(false);
    expect(s.max).toBeGreaterThan(200);
  });
  it('marks only in the status bar strip do not count as a drawn body', () => {
    expect(bodyStats(png(60, 120, (x, y) => (y < 8 ? [255, 255, 255] : [0, 0, 0]))).blank).toBe(true);
  });
  it('refuses a file that is not a PNG', () => {
    expect(() => bodyStats(Buffer.from('nope'.repeat(20)))).toThrow(/not a PNG/);
  });
});
