// Checks on one simulator picture. Plain node, no packages, so a test can run it on real bytes.
'use strict';
const { inflateSync } = require('node:zlib');

const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** Decode a non-interlaced 8-bit PNG: undo the filter of EVERY row (None, Sub, Up, Average, Paeth). simctl filters every row. */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8;
  let width = 0, height = 0, depth = 8, colorType = 6, interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off); off += 4;
    const type = buf.toString('ascii', off, off + 4); off += 4;
    const data = buf.subarray(off, off + len); off += len + 4;
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const channels = CHANNELS[colorType];
  // A format this reader cannot decode must fail the run, never pass it.
  if (!channels || depth !== 8 || interlace !== 0) throw new Error(`unsupported PNG (color type ${colorType}, depth ${depth}, interlace ${interlace})`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('truncated PNG data');
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[(stride + 1) * y];
    const src = (stride + 1) * y + 1;
    const dst = stride * y;
    const up = y > 0 ? dst - stride : -1;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? px[dst + i - channels] : 0;
      const b = up >= 0 ? px[up + i] : 0;
      const c = up >= 0 && i >= channels ? px[up + i - channels] : 0;
      let v = raw[src + i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      px[dst + i] = v & 255;
    }
  }
  return { width, height, channels, px };
}

/** Standard deviation of luma over the middle of the picture (20% to 85% of the height, where the content is). */
function pngLumaStd(buf) {
  const { width, height, channels, px } = decodePng(buf);
  const y0 = Math.floor(height * 0.2), y1 = Math.floor(height * 0.85);
  let n = 0, sum = 0, sq = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = 0; x < width; x += 3) {
      const p = (y * width + x) * channels;
      const luma = channels < 3 ? px[p] : 0.2126 * px[p] + 0.7152 * px[p + 1] + 0.0722 * px[p + 2];
      n += 1; sum += luma; sq += luma * luma;
    }
  }
  const mean = sum / Math.max(1, n);
  return Math.sqrt(Math.max(0, sq / Math.max(1, n) - mean * mean));
}

/** A picture whose content area is near-uniform is a missed paint. */
const SOLID_FRAME_STD = 5;
const isSolidFrame = (buf) => pngLumaStd(buf) < SOLID_FRAME_STD;

/** Cut text, read from layout: the app measures each Text against its own lines and reports the ones that were clipped. */
function truncatedTexts(status) {
  return Array.isArray(status?.truncated) ? status.truncated : [];
}

module.exports = { decodePng, pngLumaStd, SOLID_FRAME_STD, isSolidFrame, truncatedTexts };
