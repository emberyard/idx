import { MENUS } from '#config';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../lib/cn';
import { Listbox, type ListboxOption, moveActive, optionDomId } from './Listbox';
import { Loader } from './Loader';
import { Popover } from './Popover';

/**
 * ticket 1164 (wave 3 kit): a one-of-many picker. The trigger is a button (`aria-haspopup="listbox"`, `aria-expanded`), the choices are the kit's own `Listbox` in a
 * `Popover`. Focus stays on the trigger and the listbox follows it with `aria-activedescendant`: Up and Down move, Home and End jump, a letter jumps to the next
 * choice that starts with it (type-ahead), Enter or Space choose, Esc closes. The chosen option shows a tick. Same height, edge, radius, ring and disabled opacity as `Input`.
 */
export const SELECT_VARIANTS = ['default'] as const;
export const SELECT_SIZE_TOKENS = { md: 'input', sm: 'input-sm' } as const;
const heights = { md: 'h-input', sm: 'h-input-sm' } as const;
export interface SelectProps {
  value: string | null;
  onValueChange: (id: string) => void;
  options: readonly ListboxOption[];
  /** The accessible name ("Branch"). */
  label: string;
  placeholder?: string;
  emptyText: string;
  size?: keyof typeof heights;
  disabled?: boolean;
  invalid?: boolean;
  loading?: boolean;
  className?: string;
  id?: string;
  /** `data-testid` of the trigger button. */
  testId?: string;
  'aria-describedby'?: string | undefined;
  /** Starts open (a picture of the open list). */
  defaultOpen?: boolean;
}
/** ticket 1164 (K6): contract props (`KIT.Select.props`), typed against `SelectProps`. */
export const SELECT_PROPS = ['testId'] as const satisfies readonly (keyof SelectProps)[];
export function Select({ value, onValueChange, options, label, placeholder, emptyText, size = 'md', disabled = false, invalid = false, loading = false, className, id, testId, 'aria-describedby': describedBy, defaultOpen = false }: SelectProps) {
  const [open, setOpen] = useState(defaultOpen);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const chosen = options.find((o) => o.id === value) ?? null;
  const [active, setActive] = useState<string | null>(value);
  const typed = useRef({ text: '', at: 0 });
  useEffect(() => {
    if (!open) return;
    const chosenEnabled = value !== null && options.some((o) => o.id === value && !o.disabled);
    setActive(chosenEnabled ? value : moveActive(options, null, 1));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const decorated = useMemo<ListboxOption[]>(() => options.map((o) => (o.id === value ? { ...o, trail: <Check aria-hidden className="size-icon-sm text-muted-foreground" /> } : o)), [options, value]);
  const choose = (next: string) => {
    if (options.some((o) => o.id === next && o.disabled)) return;
    onValueChange(next); setOpen(false); trigger.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); }
      return;
    }
    const enabled = options.filter((o) => !o.disabled);
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => moveActive(options, a, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => moveActive(options, a, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(enabled[0]?.id ?? null); }
    else if (e.key === 'End') { e.preventDefault(); setActive(enabled.at(-1)?.id ?? null); }
    else if (e.key === 'Enter' || e.key === ' ') {
      // A space inside a type-ahead word is part of the word, not a commit.
      if (e.key === ' ' && typed.current.text !== '') {
        e.preventDefault();
        const now = performance.now();
        typed.current = { text: `${typed.current.text} `, at: now };
        const hit = enabled.find((o) => o.label.toLowerCase().startsWith(typed.current.text));
        if (hit) setActive(hit.id);
        return;
      }
      e.preventDefault();
      if (active !== null) choose(active);
    } else if (e.key === 'Tab') setOpen(false);
    else if (e.key.length === 1) {
      const now = performance.now();
      const fresh = now - typed.current.at > MENUS.typeaheadResetMs;
      typed.current = { text: (fresh ? '' : typed.current.text) + e.key.toLowerCase(), at: now };
      const hit = enabled.find((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (hit) setActive(hit.id);
    }
  };
  return (
    <>
      <button
        ref={trigger} id={id} data-testid={testId} type="button" role="combobox" disabled={disabled} aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active !== null ? optionDomId(listId, active) : undefined} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        data-kit="select" data-variant="default" data-size={size} data-open={open || undefined}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKeyDown}
        className={cn('flex w-full items-center gap-2 rounded-md border border-field-border bg-transparent px-3 text-left type-ui text-foreground transition-quick focus-ring hover:border-foreground/40 aria-invalid:border-danger-text disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity)', heights[size], className)}
      >
        <span className={cn('min-w-0 flex-1 truncate', !chosen && 'text-subtle-foreground')}>{chosen?.label ?? placeholder ?? ''}</span>
        {loading ? <Loader className="size-icon-status" /> : null}
        <ChevronDown aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      </button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={trigger} label={label} focus="stay" role="presentation" matchAnchorWidth>
        <Listbox id={listId} label={label} options={decorated} activeId={active} onActiveChange={setActive} onSelect={choose} emptyText={emptyText} />
      </Popover>
    </>
  );
}
