import { Image } from 'react-native';
import { BRAND_COLOUR, BRAND_ICONS, type BrandIconId, type BrandIconSize } from '@idx/protocol/brand-icons';
import { BRAND_PNG } from './brandPng';
import { useTheme } from './theme';

const PX: Record<BrandIconSize, number> = { 12: 12, 14: 14, 16: 16, 20: 20 };

type BrandMarkProps = {
  id: string;
  size?: BrandIconSize;
  /** One ink for every company (the phone web's mono marks): the mark takes this colour. */
  mono?: string;
  /** Spoken name when it is more than the mark's own (IDX-1677: "OpenAI · gpt-5"). */
  label?: string;
};

/** Ticket 813: the shared registry, drawn from a bundled PNG (the native app has no SVG library). */
export function BrandMark({ id, size = 14, mono, label }: BrandMarkProps) {
  const { name } = useTheme();
  const uri = BRAND_PNG[BRAND_COLOUR[id as BrandIconId]?.kind === 'ink' && name === 'dark' ? `${id}-white` : id];
  const known = (BRAND_ICONS as Record<string, { label: string } | undefined>)[id];
  if (!uri || !known) return null;
  return (
    <Image
      accessibilityRole="image"
      accessibilityLabel={label ?? known.label}
      source={{ uri }}
      style={[{ width: PX[size], height: PX[size] }, mono ? { tintColor: mono } : null]}
    />
  );
}

export const isBrandIcon = (id: string): id is BrandIconId => id in BRAND_ICONS;
