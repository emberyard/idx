import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const mobile = join(here, '../../../apps/mobile');
const guard = createRequire(import.meta.url)(join(mobile, 'scripts/frameGuard.cjs')) as {
  decodePng: (b: Buffer) => { width: number; height: number; channels: number; px: Buffer };
  pngLumaStd: (b: Buffer) => number;
  isSolidFrame: (b: Buffer) => boolean;
  truncatedTexts: (s: unknown) => string[];
};

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};
const paeth = (a: number, b: number, c: number): number => { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** Encode RGBA pixels the way simctl does: EVERY row filtered. `filters[y % filters.length]` picks the filter of row y. */
function encode(width: number, height: number, px: Buffer, filters: number[]): Buffer {
  const stride = width * 4;
  const out: number[] = [];
  for (let y = 0; y < height; y += 1) {
    const f = filters[y % filters.length]!;
    out.push(f);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= 4 ? px[y * stride + i - 4]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const c = y > 0 && i >= 4 ? px[(y - 1) * stride + i - 4]! : 0;
      const x = px[y * stride + i]!;
      out.push(((f === 0 ? x : f === 1 ? x - a : f === 2 ? x - b : f === 3 ? x - ((a + b) >> 1) : x - paeth(a, b, c)) + 256) & 255);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(out))), chunk('IEND', Buffer.alloc(0))]);
}

const W = 60, H = 100;
function picture(fn: (x: number, y: number) => number): Buffer {
  const px = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const v = fn(x, y); const p = (y * W + x) * 4; px[p] = v; px[p + 1] = v; px[p + 2] = v; px[p + 3] = 255; }
  return px;
}
const busy = (x: number, y: number): number => ((x * 37 + y * 91 + ((x * y) % 17) * 11) % 200) + 20;

describe('black-frame guard', () => {
  it('FAILS on the real black frame from the shots base (every row filtered)', () => {
    const png = readFileSync(join(mobile, 'test/fixtures/black-frame-1087.png'));
    expect(guard.pngLumaStd(png)).toBe(0);
    expect(guard.isSolidFrame(png)).toBe(true);
  });

  it('FAILS on the whole real picture when the capture folder is on this Mac', () => {
    const real = join(process.env.HOME ?? '', 'Library/Caches/rahul-reset/idx/research/ui-overhaul-library/elite-m0-2026-11-20/review/pr-shots-n4/1087/chat-serious-dark-iPhone-16-Pro.png');
    if (!existsSync(real)) return;
    expect(guard.isSolidFrame(readFileSync(real))).toBe(true);
  });

  it('a solid frame fails whatever filter the encoder used', () => {
    for (const filters of [[0], [1], [2], [3], [4], [1, 2, 3, 4]]) {
      expect(guard.isSolidFrame(encode(W, H, picture(() => 0), filters))).toBe(true);
      expect(guard.isSolidFrame(encode(W, H, picture(() => 120), filters))).toBe(true);
    }
  });

  it('a normal picture passes, with the same number the raw pixels give, under every filter', () => {
    const px = picture(busy);
    let n = 0, sum = 0, sq = 0;
    for (let y = Math.floor(H * 0.2); y < Math.floor(H * 0.85); y += 2) for (let x = 0; x < W; x += 3) { const v = busy(x, y); n += 1; sum += v; sq += v * v; }
    const want = Math.sqrt(sq / n - (sum / n) ** 2);
    expect(want).toBeGreaterThan(20);
    for (const filters of [[0], [1], [2], [3], [4], [1, 2, 3, 4]]) {
      const png = encode(W, H, px, filters);
      expect(guard.pngLumaStd(png)).toBeCloseTo(want, 6);
      expect(guard.isSolidFrame(png)).toBe(false);
    }
  });

  it('decodes filtered rows back to the original pixels', () => {
    const px = picture(busy);
    expect(guard.decodePng(encode(W, H, px, [1, 2, 3, 4])).px.equals(px)).toBe(true);
  });

  it('a picture it cannot read fails the run instead of passing it', () => {
    expect(() => guard.pngLumaStd(Buffer.from('not a png at all'))).toThrow();
  });
});

describe('cut text from the layout report', () => {
  it('lists what the app reported, and nothing else', () => {
    expect(guard.truncatedTexts({ truncated: ['Send failu'] })).toEqual(['Send failu']);
    expect(guard.truncatedTexts({ truncated: [] })).toEqual([]);
    expect(guard.truncatedTexts(null)).toEqual([]);
  });
});
