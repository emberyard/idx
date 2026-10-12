import type { LucideIcon } from 'lucide-react';
import { Check } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useFloating } from './floating';
import { Kbd } from './Kbd';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';
import { usePresence } from './presence';

export type MenuEntry =
  | { kind: 'item'; id: string; label: string; description?: string; icon?: LucideIcon; keys?: string; disabled?: boolean; destructive?: boolean; checked?: boolean; /** Leave the menu open (e.g. to switch to a sub-list). */ keepOpen?: boolean; onSelect: () => void }
  | { kind: 'separator'; id: string }
  | { kind: 'label'; id: string; label: string };

export interface MenuTriggerProps {
  ref: (el: HTMLElement | null) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  onClick: () => void;
}
export interface DropdownMenuProps {
  label: string;
  entries: MenuEntry[];
  trigger?: (p: MenuTriggerProps) => ReactNode;
  anchorRef?: RefObject<HTMLElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
}

export function DropdownMenu({ label, entries, trigger, anchorRef, open: openProp, onOpenChange, side = 'bottom', align = 'start' }: DropdownMenuProps) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback((o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  }, [onOpenChange]);
  const triggerEl = useRef<HTMLElement | null>(null);
  const anchor = anchorRef ?? triggerEl;
  const menu = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open);
  const pos = useFloating(anchor, menu, mounted, { side, align });
  const items = entries.filter((e): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item' && !e.disabled);
  const [active, setActive] = useState(0);
  useOverlayRegistration(open);
  const itemKey = items.map((i) => i.id).join('\n');
  useEffect(() => { setActive(0); }, [itemKey]);

  useEffect(() => {
    if (!open) return;
    setActive(0);
    menu.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, anchor, setOpen]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) anchor.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (closing) { e.preventDefault(); return; } // leaving: a second Enter must not run the item again
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % Math.max(items.length, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + items.length) % Math.max(items.length, 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const it = items[active]; if (it) { if (!it.keepOpen) close(true); it.onSelect(); } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <>
      {trigger?.({
        ref: (el) => { triggerEl.current = el; },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: () => setOpen(!open),
      })}
      {mounted ? (
        <Portal>
          <div
            ref={menu}
            role="menu"
            data-closing={closing || undefined}
            aria-hidden={closing || undefined}
            aria-label={label}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            className="glass fixed z-50 min-w-menu-min animate-popup-in rounded-lg border border-border p-1 text-sm shadow-menu outline-none data-[closing]:pointer-events-none data-[closing]:animate-popup-out"
          >
            {entries.map((e) => {
              if (e.kind === 'separator') return <div key={e.id} role="separator" className="my-1 h-px bg-border" />;
              if (e.kind === 'label') return <div key={e.id} className="px-2 py-1 text-xs font-medium text-subtle-foreground">{e.label}</div>;
              const idx = items.indexOf(e);
              const Icon = e.icon;
              return (
                <div
                  key={e.id}
                  role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={e.checked}
                  aria-disabled={e.disabled || undefined}
                  data-active={idx === active || undefined}
                  onMouseEnter={() => idx >= 0 && setActive(idx)}
                  onClick={() => { if (!e.disabled) { if (!e.keepOpen) close(true); e.onSelect(); } }}
                  className={cn(
                    'flex min-h-menu-item cursor-default items-center gap-2 rounded-sm px-2 py-1 transition-quick',
                    'data-[active]:bg-hover [&_svg]:size-icon [&_svg]:text-muted-foreground',
                    e.destructive && 'text-error-foreground',
                    e.disabled && 'opacity-(--idx-effect-disabled-opacity)',
                  )}
                >
                  {Icon ? <Icon aria-hidden /> : null}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{e.label}</span>
                    {e.description ? <span className="truncate text-xs text-muted-foreground">{e.description}</span> : null}
                  </span>
                  {e.checked ? <Check aria-hidden /> : null}
                  {e.keys ? <Kbd keys={e.keys} /> : null}
                </div>
              );
            })}
          </div>
        </Portal>
      ) : null}
    </>
  );
}
