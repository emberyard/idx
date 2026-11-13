import { Image } from 'react-native';
import { BRAND_COLOUR, BRAND_ICONS, type BrandIconId, type BrandIconSize } from '@idx/protocol/brand-icons';
import { BRAND_PNG } from './brandPng';
import { ICON, useTheme } from './theme';

const PX: Record<BrandIconSize, number> = { 12: ICON.status, 14: ICON.sm, 16: ICON.md, 20: ICON.lg };

/** Ticket 813: the shared registry, drawn from a bundled PNG (the native app has no SVG library). */
export function BrandMark({ id, size = ICON.sm, mono }: { id: string; size?: number; /** One ink for every company (the phone web's mono CLI marks): the mark takes this colour. */ mono?: string }) {
  const { name } = useTheme();
  const uri = BRAND_PNG[BRAND_COLOUR[id as BrandIconId]?.kind === 'ink' && name === 'dark' ? `${id}-white` : id];
  const known = (BRAND_ICONS as Record<string, { label: string } | undefined>)[id];
  if (!uri || !known) return null;
  const box = size in PX ? PX[size as BrandIconSize] : size;
  return (
    <Image
      accessibilityRole="image"
      accessibilityLabel={known.label}
      source={{ uri }}
      style={[{ width: box, height: box }, mono ? { tintColor: mono } : null]}
    />
  );
}

export const isBrandIcon = (id: string): id is BrandIconId => id in BRAND_ICONS;
