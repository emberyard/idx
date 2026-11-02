import { Image } from 'react-native';
import { BRAND_ICONS, type BrandIconId, type BrandIconSize } from '@idx/protocol/brand-icons';
import { BRAND_PNG } from './brandPng';

const PX: Record<BrandIconSize, number> = { 12: 12, 14: 14, 16: 16, 20: 20 };

/** Ticket 813: the shared registry, drawn from a bundled PNG (the native app has no SVG library). */
export function BrandMark({ id, size = 14 }: { id: string; size?: BrandIconSize }) {
  const uri = BRAND_PNG[id];
  const known = (BRAND_ICONS as Record<string, { label: string } | undefined>)[id];
  if (!uri || !known) return null;
  return (
    <Image
      accessibilityRole="image"
      accessibilityLabel={known.label}
      source={{ uri }}
      style={{ width: PX[size], height: PX[size] }}
    />
  );
}

export const isBrandIcon = (id: string): id is BrandIconId => id in BRAND_ICONS;
