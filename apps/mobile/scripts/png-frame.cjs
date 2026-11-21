// Reads a simulator screenshot (8-bit RGB or RGBA PNG) and measures its body, so a frame that never drew can be refused.
// The status bar and the home indicator are skipped: they are drawn by the system even when the app is black.
const zlib = require('node:zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodePng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let pos = 8;
  let header = null;
  const data = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!header) throw new Error('PNG has no header');
  if (header.depth !== 8 || (header.color !== 2 && header.color !== 6) || header.interlace !== 0) {
    throw new Error(`unsupported PNG (depth ${header.depth}, color type ${header.color}, interlace ${header.interlace})`);
  }
  const bpp = header.color === 6 ? 4 : 3;
  const stride = header.width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(data));
  if (raw.length < (stride + 1) * header.height) throw new Error('PNG data is short');
  const px = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? px[dst + x - bpp] : 0;
      const b = y > 0 ? px[dst - stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      px[dst + x] = v & 255;
    }
  }
  return { width: header.width, height: header.height, bpp, px };
}

/** Luma range of the picture body. `blank` is true when the body is one flat colour (a black or empty screen). */
function bodyStats(buf, { top = 0.12, bottom = 0.94, flat = 8 } = {}) {
  const { width, height, bpp, px } = decodePng(buf);
  let min = 255;
  let max = 0;
  let n = 0;
  for (let y = Math.floor(height * top); y < Math.floor(height * bottom); y += 3) {
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * bpp;
      const l = Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
      if (l < min) min = l;
      if (l > max) max = l;
      n += 1;
    }
  }
  return { min, max, range: max - min, samples: n, blank: n === 0 || max - min < flat };
}

/**
 * True when an iOS system banner (a notification slid in over the top of the screen, e.g. a first-boot feature introduction) covers the band
 * under the status bar: most of that band is the banner's flat material (light grey in dark mode, mid grey in light mode), which the app's own
 * bar never is (dark page or near-white page with a little text). The capture waits and takes the picture again.
 */
function bannerUp(buf, appearance) {
  const { width, height, bpp, px } = decodePng(buf);
  let hit = 0;
  let n = 0;
  // The band between the status bar and the app's own title: the page colour, unless a banner's material covers it.
  for (let y = Math.floor(height * 0.068); y < Math.floor(height * 0.082); y += 2) {
    for (let x = Math.floor(width * 0.1); x < Math.floor(width * 0.9); x += 4) {
      const i = (y * width + x) * bpp;
      const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      if (appearance === 'dark' ? l >= 26 && l <= 70 : l >= 190 && l <= 236) hit += 1;
      n += 1;
    }
  }
  return n > 0 && hit / n > 0.8;
}

module.exports = { decodePng, bodyStats, bannerUp };
