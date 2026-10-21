import type { LucideIcon } from 'lucide-react';
import { slotColor } from '../lib/projectAccent';

const cache = new Map<number, LucideIcon>();

/** ticket 379: a round colour swatch for a project-colour slot, shaped like a menu icon (the menu sizes every svg). */
export function swatchIcon(slot: number): LucideIcon {
  let icon = cache.get(slot);
  if (!icon) {
    icon = ((props: { className?: string }) => (
      <svg viewBox="0 0 24 24" aria-hidden data-swatch={slot} className={props.className}><circle cx="12" cy="12" r="7" fill={slotColor(slot)} /></svg>
    )) as unknown as LucideIcon;
    cache.set(slot, icon);
  }
  return icon;
}
