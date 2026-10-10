import type { LucideIcon } from 'lucide-react';
import { type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';

export interface TabItem<V extends string> { value: V; label: string; icon?: LucideIcon }
export interface TabsProps<V extends string> {
  label: string;
  items: readonly TabItem<V>[];
  value: V;
  onValueChange: (v: V) => void;
  variant?: 'segmented' | 'underline';
  idBase?: string;
}

export function Tabs<V extends string>({ label, items, value, onValueChange, variant = 'segmented', idBase }: TabsProps<V>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.value === value);
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = items[(i + d + items.length) % items.length];
    if (!next) return;
    onValueChange(next.value);
    refs.current[next.value]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown}
      className={variant === 'segmented' ? 'inline-flex items-center gap-0.5 rounded-lg bg-input/40 p-0.5' : 'flex items-center gap-1'}>
      {items.map((t) => {
        const selected = t.value === value;
        const Icon = t.icon;
        return (
          <button
            key={t.value}
            ref={(el) => { refs.current[t.value] = el; }}
            type="button"
            role="tab"
            id={idBase ? `${idBase}-tab-${t.value}` : undefined}
            aria-controls={idBase ? `${idBase}-panel-${t.value}` : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onValueChange(t.value)}
            className={cn(
              'inline-flex items-center gap-1.5 font-medium transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon-sm',
              variant === 'segmented'
                ? cn('h-control-xs rounded-md px-2.5 text-xs', selected ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')
                : cn('h-control-sm rounded-control px-2.5 text-sm', selected ? 'bg-hover text-foreground' : 'text-muted-foreground hover:text-foreground'),
            )}
          >
            {Icon ? <Icon aria-hidden /> : null}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
