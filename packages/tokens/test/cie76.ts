import { oklchToSrgb } from '../src/color.ts';

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

/** sRGB (0..1, gamma-encoded) to CIELAB, D65. */
export function srgbToLab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIE76 colour difference between two `oklch(L C H)` strings (clamped into sRGB). */
export function cie76(a: string, b: string): number {
  const lab = (v: string) => {
    const m = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(v);
    if (!m) throw new Error(`not an oklch colour: ${v}`);
    const rgb = oklchToSrgb(Number(m[1]), Number(m[2]), Number(m[3])).map((x) => Math.min(1, Math.max(0, x))) as [number, number, number];
    return srgbToLab(rgb);
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
