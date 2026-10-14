import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { pixelSize } from './image-header';

/** A real, decodable PNG of a flat colour (IHDR + IDAT + IEND) at any size. */
export function solidPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3, 0x7f); row[0] = 0;
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('pixelSize (IDX-224)', () => {
  it('reads PNG from the IHDR: a 4K and a 2x Retina screenshot', () => {
    expect(pixelSize(solidPng(3840, 2160))).toEqual({ width: 3840, height: 2160 });
    expect(pixelSize(solidPng(2880, 1800))).toEqual({ width: 2880, height: 1800 }); // 1440x900 points at 2x
  });
  it('reads GIF, JPEG (past an APP0 segment), WebP (VP8X) and BMP', () => {
    const gif = Buffer.from('GIF89a\x40\x01\xf0\x00\x00\x00\x00', 'latin1');
    expect(pixelSize(gif)).toEqual({ width: 320, height: 240 });
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14), Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01])]);
    expect(pixelSize(jpg)).toEqual({ width: 800, height: 600 });
    const webp = Buffer.alloc(32); webp.write('RIFF', 0); webp.write('WEBP', 8); webp.write('VP8X', 12); webp.writeUIntLE(1199, 24, 3); webp.writeUIntLE(799, 27, 3);
    expect(pixelSize(webp)).toEqual({ width: 1200, height: 800 });
    const bmp = Buffer.alloc(30); bmp.write('BM', 0); bmp.writeInt32LE(640, 18); bmp.writeInt32LE(-480, 22);
    expect(pixelSize(bmp)).toEqual({ width: 640, height: 480 });
  });
  it('is null for anything else, a cut header, or a zero size', () => {
    expect(pixelSize(Buffer.from('hello world, not an image at all'))).toBeNull();
    expect(pixelSize(solidPng(10, 10).subarray(0, 20))).toBeNull();
    expect(pixelSize(new Uint8Array())).toBeNull();
    expect(pixelSize(solidPng(0, 5))).toBeNull();
  });
});
