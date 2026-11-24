/** OKLCH → gamma-encoded sRGB in 0..1 (Ottosson reference matrices). */
export function oklchToSrgb(l: number, c: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3;
  const M = m_ ** 3;
  const S = s_ ** 3;
  const r = 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S;
  const g = -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S;
  const bl = -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S;
  const enc = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return [enc(r), enc(g), enc(bl)];
}

export const inGamut = (rgb: readonly number[]): boolean => rgb.every((v) => v >= 0 && v <= 1);

export function toHex(rgb: readonly number[]): string {
  return (
    '#' +
    rgb
      .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

/** A colour in gamma-encoded sRGB (0..1) with straight alpha. */
export interface Rgba { r: number; g: number; b: number; a: number }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const num = (s: string) => (s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s));

/**
 * Parses the colour syntaxes the token tables use: `#rgb[a]`/`#rrggbb[aa]`, `rgb()/rgba()` (comma or space form),
 * `oklch(L C H[ / A])` and `transparent`. Out-of-gamut OKLCH is clipped per channel, as Chromium paints it.
 */
export function parseColor(input: string): Rgba {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s.startsWith('#')) {
    const h = s.slice(1);
    const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
    const [r, g, b, a] = [0, 2, 4, 6].map((i) => (i < full.length ? parseInt(full.slice(i, i + 2), 16) / 255 : 1));
    return { r: r!, g: g!, b: b!, a: a! };
  }
  const fn = /^(rgba?|oklch)\((.*)\)$/.exec(s);
  if (!fn) throw new Error(`parseColor: unsupported colour "${input}"`);
  const [main, alpha] = fn[2]!.includes('/') ? fn[2]!.split('/') : [fn[2]!, undefined];
  const parts = main!.split(/[\s,]+/).filter(Boolean);
  let a = alpha !== undefined ? num(alpha.trim()) : parts.length === 4 ? num(parts[3]!) : 1;
  if (fn[1] === 'oklch') {
    const [l, c, h] = parts.map(num) as [number, number, number];
    const [r, g, b] = oklchToSrgb(l, c, h).map(clamp01) as [number, number, number];
    return { r, g, b, a: clamp01(a) };
  }
  const [r, g, b] = parts.slice(0, 3).map((p) => (p.endsWith('%') ? num(p) : parseFloat(p) / 255)) as [number, number, number];
  a = clamp01(a);
  return { r, g, b, a };
}

/** Source-over compositing of `top` onto `bottom` in gamma sRGB (what the browser paints). */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

/** Tailwind `x/NN` and `color-mix(in srgb, x NN%, transparent)`: same colour, alpha scaled. */
export const withAlpha = (c: Rgba, k: number): Rgba => ({ ...c, a: c.a * k });

export function relativeLuminance({ r, g, b }: Rgba): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2.x contrast ratio of two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

export const rgbaToHex = (c: Rgba): string => toHex([c.r, c.g, c.b]);

/** Gamma-encoded sRGB (0..1) → OKLCH `{ l, c, h }` (Ottosson inverse matrices; h in degrees 0..360, 0 when c ≈ 0). */
export function srgbToOklch({ r, g, b }: Pick<Rgba, 'r' | 'g' | 'b'>): { l: number; c: number; h: number } {
  const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l_ = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m_ = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s_ = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const Bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const c = Math.hypot(A, Bb);
  const h = c < 1e-4 ? 0 : ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}
