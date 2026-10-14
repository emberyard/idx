import { IMAGE_HEADER as H, IMAGE_SOF_MARKERS, PNG_SIGNATURE_HEX } from '@idx/protocol/config-desktop';

/**
 * IDX-224: pixel size of an image read straight from its header bytes (PNG, JPEG, GIF, WebP, BMP), no decoder involved.
 * nativeImage reports POINTS for a `@2x` file name and cannot read some files at all; the header is always the real
 * pixel size, so a Retina screenshot (or a file named `x@2x.png`) is sized and scaled correctly.
 */
export interface PixelSize { width: number; height: number }

const SOF = new Set(Buffer.from(IMAGE_SOF_MARKERS, 'hex'));
const text = (b: Buffer, at: number, n: number): string => b.toString('latin1', at, at + n);

function jpeg(b: Buffer): PixelSize | null {
  let o = H.jpeg.firstSegment;
  while (o + H.jpeg.scanTail < b.length) {
    if (b[o] !== H.jpeg.prefix) { o += 1; continue; }
    const marker = b[o + 1]!;
    if (marker === H.jpeg.prefix) { o += 1; continue; }
    if (SOF.has(marker)) return { height: b.readUInt16BE(o + H.jpeg.frameHeight), width: b.readUInt16BE(o + H.jpeg.frameWidth) };
    // Standalone markers (TEM, RSTn, SOI) carry no length; every other segment is `FF m <len16> …`.
    o += marker === H.jpeg.tem || marker === H.jpeg.soi || (marker >= H.jpeg.rstFirst && marker <= H.jpeg.rstLast) ? H.jpeg.segmentOverhead : H.jpeg.segmentOverhead + b.readUInt16BE(o + H.jpeg.lengthAt);
  }
  return null;
}

function webp(b: Buffer): PixelSize | null {
  const w = H.webp;
  const kind = text(b, w.chunk, 4);
  if (kind === 'VP8X') return { width: b.readUIntLE(w.vp8x.width, 3) + 1, height: b.readUIntLE(w.vp8x.height, 3) + 1 };
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(w.vp8l);
    return { width: (bits & w.mask14) + 1, height: ((bits >>> w.bits14) & w.mask14) + 1 };
  }
  if (kind === 'VP8 ') return { width: b.readUInt16LE(w.vp8.width) & w.mask14, height: b.readUInt16LE(w.vp8.height) & w.mask14 };
  return null;
}

/** Null when the bytes are not a recognised image or the header is cut short. */
export function pixelSize(bytes: Uint8Array): PixelSize | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: PixelSize | null = null;
  if (b.length >= H.png.minBytes && b.toString('hex', 0, 8) === PNG_SIGNATURE_HEX) size = { width: b.readUInt32BE(H.png.width), height: b.readUInt32BE(H.png.height) };
  else if (b.length >= H.jpeg.minBytes && b[0] === H.jpeg.prefix && b[1] === H.jpeg.soi) size = jpeg(b);
  else if (b.length >= H.gif.minBytes && text(b, 0, 3) === 'GIF') size = { width: b.readUInt16LE(H.gif.width), height: b.readUInt16LE(H.gif.height) };
  else if (b.length >= H.webp.minBytes && text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP') size = webp(b);
  else if (b.length >= H.bmp.minBytes && text(b, 0, 2) === 'BM') size = { width: b.readInt32LE(H.bmp.width), height: Math.abs(b.readInt32LE(H.bmp.height)) };
  return size && size.width > 0 && size.height > 0 ? size : null;
}
