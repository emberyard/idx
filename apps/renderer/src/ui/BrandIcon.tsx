import { BRAND_COLOUR, BRAND_ICONS, brandColourMarkup, type BrandIconId, type BrandIconToken } from '@idx/protocol/brand-icons';
import { useId, type SVGProps } from 'react';
import { cn } from '../lib/cn';
import { usePrefs } from '../theme/prefs';
import { useTheme } from '../theme/theme';
import { brandColourReaches } from './brandContrast';

const SIZE: Record<BrandIconToken, string> = {
  'icon-status': 'size-icon-status',
  'icon-sm': 'size-icon-sm',
  icon: 'size-icon',
  'icon-lg': 'size-icon-lg',
};

/**
 * Ticket 813: the company or generic mark from the shared registry. Ticket 837: a CLI mark is drawn in its vendor's own colours
 * (never recoloured: vendor rules forbid it) only when Settings ▸ Appearance ▸ CLI marks ▸ Colour is on (ticket 1172: off by default) and the
 * colour reaches 3:1 on the surface; otherwise, and with `tone="mono"` (a surface that keeps its own colour), it uses currentColor;
 * then, like the generic marks, it uses currentColor. A black-or-white vendor mark (Grok, Cursor) takes the foreground token.
 * The accessible name is the CLI when this icon is the label.
 */
export function BrandIcon({ id, size = 'icon', label, tone = 'auto', className, ...rest }: {
  id: BrandIconId;
  /** `mono`: always currentColor (amber / red cards, metered accounts). */
  tone?: 'auto' | 'mono';
  size?: BrandIconToken;
  /** When set, this icon is the name (role=img). Otherwise it is decorative. */
  label?: string;
  className?: string;
} & Omit<SVGProps<SVGSVGElement>, 'id' | 'children'>) {
  const icon = BRAND_ICONS[id];
  const named = label !== undefined;
  const uid = useId();
  // ticket 1172: monochrome by default (the vendor orange sat beside every status mark); colour is an opt-in, and only where it reaches 3:1.
  const colourOn = usePrefs((s) => s.cliMarkColour === true);
  const theme = useTheme((t) => t.resolved);
  const colour = tone === 'auto' && colourOn && brandColourReaches(id, theme === 'dark' ? 'dark' : 'light') ? BRAND_COLOUR[id] : undefined;
  return (
    <svg
      {...rest}
      data-brand-icon={id}
      data-brand-size={size}
      data-brand-tone={colour ? 'colour' : 'mono'}
      viewBox={icon.viewBox}
      role={named ? 'img' : undefined}
      aria-label={named ? label : undefined}
      aria-hidden={named ? undefined : true}
      className={cn(SIZE[size], 'shrink-0', colour?.kind === 'ink' && 'text-foreground', className)}
      fill={colour?.kind === 'flat' ? colour.fill : 'currentColor'}
    >
      {colour?.kind === 'art'
        ? <g dangerouslySetInnerHTML={{ __html: brandColourMarkup(colour.markup, uid) }} />
        : icon.paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
