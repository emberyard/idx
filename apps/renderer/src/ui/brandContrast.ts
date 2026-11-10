import { contrast, paint, parseColor, type ThemeName } from '@idx/tokens';
import { BRAND_DOMINANT, type BrandIconId } from '@idx/protocol/brand-icons';

/**
 * ticket 1172 (colour spec §3.5 test 7): a CLI mark drawn in the vendor's colour must reach 3:1 on the surfaces it sits on (window and sidebar),
 * or it is drawn in ink. The dominant fill of each coloured mark; ink marks (Grok, Cursor, Kimi, OpenCode) take the foreground and always pass.
 */
const MIN = 3;
const SURFACES = [['background'], ['sidebar', 'grain']] as const;
const cache = new Map<string, number>();

/** Lowest contrast of the mark's dominant fill on the window and the sidebar, in one theme; Infinity when the mark has no vendor fill. */
export function brandContrast(id: BrandIconId, theme: ThemeName): number {
  const hex = BRAND_DOMINANT[id];
  if (!hex) return Infinity;
  const key = `${id}/${theme}`;
  let v = cache.get(key);
  if (v === undefined) {
    const fg = parseColor(hex);
    v = Math.min(...SURFACES.map((s) => contrast(fg, paint(theme, s))));
    cache.set(key, v);
  }
  return v;
}

/** May this mark be drawn in colour in this theme? */
export const brandColourReaches = (id: BrandIconId, theme: ThemeName): boolean => brandContrast(id, theme) >= MIN;
