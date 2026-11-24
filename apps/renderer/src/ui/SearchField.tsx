import { Search, X } from 'lucide-react';
import { type ChangeEvent, type InputHTMLAttributes, type KeyboardEvent, type Ref, useRef } from 'react';
import { cn } from '../lib/cn';
import { FIELD_HOVER } from './fieldHover';
import { IconButton } from './Button';
import { Loader } from './Loader';

/**
 * ticket 1164 (wave 3 kit): a search box. A leading magnifier, a clear button once there is text, a 12 px Loader at the end while it searches. Esc clears a non-empty
 * box and stops there; on an empty box it bubbles (so it closes whatever holds it). Same height, edge, radius and ring as `Input`; the ring is drawn on the frame
 * because the real input sits inside it.
 */
export const SEARCH_FIELD_VARIANTS = ['search'] as const;
export const SEARCH_FIELD_SIZE_TOKENS = { md: 'input', sm: 'input-sm' } as const;
const heights = { md: 'min-h-input', sm: 'min-h-input-sm' } as const;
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
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** List wiring. A settings picker becomes a combobox; a plain search box stays a search box. */
  listbox?: { expanded: boolean; controls: string; activeId?: string | null; combobox?: boolean };
  inputProps?: InputHTMLAttributes<HTMLInputElement> & { 'data-browser-search'?: string };
}
export function SearchField({ value, onValueChange, label, placeholder, clearLabel = 'Clear', size = 'md', loading = false, disabled = false, className, autoFocus, onKeyDown: onKeyDownProp, inputRef, listbox, inputProps }: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const { onKeyDown: inputKeyDown, onChange: inputOnChange, className: inputClassName, ...inputRest } = inputProps ?? {};
  const setRef = (el: HTMLInputElement | null): void => {
    input.current = el;
    if (typeof inputRef === 'function') inputRef(el);
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && value !== '') {
      e.preventDefault();
      e.stopPropagation();
      onValueChange('');
      return;
    }
    onKeyDownProp?.(e);
    if (!e.defaultPrevented) inputKeyDown?.(e);
  };
  return (
    <div
      data-kit="search-field" data-variant="search" data-size={size} data-loading={loading || undefined}
      className={cn('flex w-full items-center gap-2 rounded-md border border-field-border bg-transparent px-2 text-foreground transition-quick focus-ring-within', FIELD_HOVER, heights[size], disabled && 'pointer-events-none opacity-(--idx-effect-disabled-opacity)', className)}
    >
      <Search aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <input
        {...inputRest}
        ref={setRef} type="search" role={listbox?.combobox ? 'combobox' : 'searchbox'} aria-label={label} value={value} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
        aria-expanded={listbox ? listbox.expanded : undefined} aria-controls={listbox?.controls} aria-autocomplete={listbox ? 'list' : undefined}
        aria-activedescendant={listbox?.expanded && listbox.activeId ? listbox.activeId : undefined}
        onChange={(e: ChangeEvent<HTMLInputElement>) => { onValueChange(e.target.value); inputOnChange?.(e); }} onKeyDown={onKeyDown}
        className={cn('h-full min-w-0 flex-1 self-stretch bg-transparent type-ui outline-none placeholder:text-subtle-foreground [&::-webkit-search-cancel-button]:hidden', inputClassName)}
      />
      {loading ? <Loader className="size-icon-status" /> : null}
      {value !== '' ? <IconButton label={clearLabel} size="xs" variant="quiet" onClick={() => { onValueChange(''); input.current?.focus(); }}><X aria-hidden /></IconButton> : null}
    </div>
  );
}
