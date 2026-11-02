import { BRAND_ICONS, type BrandIconId, type BrandIconToken } from '@idx/protocol/brand-icons';
import type { SVGProps } from 'react';
import { cn } from '../lib/cn';

const SIZE: Record<BrandIconToken, string> = {
  'icon-status': 'size-icon-status',
  'icon-sm': 'size-icon-sm',
  icon: 'size-icon',
  'icon-lg': 'size-icon-lg',
};

/**
 * Ticket 813: the company or generic mark from the shared registry. Mono marks use currentColor, so light, dark
 * and the optional CLI tint all come from the text colour. The accessible name is the CLI when this icon is the label.
 */
export function BrandIcon({ id, size = 'icon', label, className, ...rest }: {
  id: BrandIconId;
  size?: BrandIconToken;
  /** When set, this icon is the name (role=img). Otherwise it is decorative. */
  label?: string;
  className?: string;
} & Omit<SVGProps<SVGSVGElement>, 'id' | 'children'>) {
  const icon = BRAND_ICONS[id];
  const named = label !== undefined;
  return (
    <svg
      {...rest}
      data-brand-icon={id}
      data-brand-size={size}
      viewBox={icon.viewBox}
      role={named ? 'img' : undefined}
      aria-label={named ? label : undefined}
      aria-hidden={named ? undefined : true}
      className={cn(SIZE[size], 'shrink-0', className)}
      fill="currentColor"
    >
      {icon.paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
