import { Search, X } from 'lucide-react';
import { type ChangeEvent, type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from './Button';
import { Loader } from './Loader';

/**
 * ticket 1164 (wave 3 kit): a search box. A leading magnifier, a clear button once there is text, a 12 px Loader at the end while it searches. Esc clears a non-empty
 * box and stops there; on an empty box it bubbles (so it closes whatever holds it). Same height, edge, radius and ring as `Input`; the ring is drawn on the frame
 * because the real input sits inside it.
 */
export const SEARCH_FIELD_VARIANTS = ['search'] as const;
export const SEARCH_FIELD_SIZE_TOKENS = { md: 'input', sm: 'input-sm' } as const;
const heights = { md: 'h-input', sm: 'h-input-sm' } as const;
export interface SearchFieldProps {
  value: string;
  onValueChange: (v: string) => void;
  /** The accessible name ("Search chats"). */
  label: string;
  placeholder?: string;
  clearLabel?: string;
  size?: keyof typeof heights;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
}
export function SearchField({ value, onValueChange, label, placeholder, clearLabel = 'Clear', size = 'md', loading = false, disabled = false, className, autoFocus }: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || value === '') return;
    e.preventDefault();
    e.stopPropagation();
    onValueChange('');
  };
  return (
    <div
      data-kit="search-field" data-variant="search" data-size={size} data-loading={loading || undefined}
      className={cn('flex w-full items-center gap-2 rounded-control border border-field-border bg-transparent px-2 text-foreground transition-quick focus-ring-within hover:border-foreground/40', heights[size], disabled && 'pointer-events-none opacity-(--idx-effect-disabled-opacity)', className)}
    >
      <Search aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <input
        ref={input} type="search" role="searchbox" aria-label={label} value={value} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onValueChange(e.target.value)} onKeyDown={onKeyDown}
        className="min-w-0 flex-1 bg-transparent type-ui outline-none placeholder:text-subtle-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {loading ? <Loader className="size-icon-status" /> : null}
      {value !== '' ? <IconButton label={clearLabel} size="xs" variant="quiet" onClick={() => { onValueChange(''); input.current?.focus(); }}><X aria-hidden /></IconButton> : null}
    </div>
  );
}
