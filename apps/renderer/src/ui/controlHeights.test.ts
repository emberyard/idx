import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT, size } from '@idx/tokens';
import { describe, expect, it } from 'vitest';

/**
 * IDX-1183 ratchet: ONE set of control heights. Controls are 28 (sm) or 32 (md); a chip is 20; a key cap 16 or 20; a badge 20.
 * The review measured 18/22/24/26/30 next to 28 and 32 on every screen. A height can only enter through a size token, and a
 * size token can only be one of these values, so no kit component can introduce a new one.
 */
const px = (v: string) => Number.parseFloat(v);
const CONTROL_TOKENS = ['control', 'control-sm', 'control-xs', 'input', 'input-sm', 'chip', 'badge', 'pill', 'kbd', 'kbd-sm', 'menu-item'] as const;
const ALLOWED = new Set([16, 20, 28, 32]);

describe('control heights: 28 and 32 only, chips 20, key caps 16 and 20', () => {
  it('every height token is on the scale', () => {
    for (const k of CONTROL_TOKENS) expect(ALLOWED.has(px((size as Record<string, string>)[k]!)), `size.${k} = ${(size as Record<string, string>)[k]}`).toBe(true);
  });
  it('the kit contract names no desktop control size off the scale', () => {
    for (const name of ['Button', 'IconButton', 'Input', 'SearchField', 'Select', 'Segmented', 'Tabs', 'Chip', 'Badge', 'Kbd', 'Check'] as const) {
      const spec = KIT[name];
      for (const [k, v] of Object.entries(spec.sizes.desktop ?? {})) expect(ALLOWED.has(v), `${name}.${k} = ${v}`).toBe(true);
    }
  });
  it('kit components set a control height only through a token (no h-[26px], h-6, h-7 or min-h-[22px] on a control)', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((n) => /\.tsx$/.test(n) && !/\.test\./.test(n))) {
      const src = readFileSync(join(dir, f), 'utf8');
      // h-5 (20), h-7 (28) and h-8 (32) are on the scale; everything else from h-4.5 to h-7.5 or an arbitrary px between 17 and 31 is not.
      for (const m of src.matchAll(/\b(?:min-)?h-(\[(\d+)px\]|(\d+(?:\.\d+)?))\b/g)) {
        const v = m[2] ? Number(m[2]) : Number(m[3]) * 4;
        if (v >= 17 && v <= 31 && !ALLOWED.has(v)) bad.push(`${f}: ${m[0]} (${v}px)`);
      }
    }
    expect(bad).toEqual([]);
  });
});
