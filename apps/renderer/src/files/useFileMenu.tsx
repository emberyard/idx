import { type MouseEvent, type ReactNode, type RefObject, useRef, useState } from 'react';
import { DropdownMenu, type MenuEntry } from '../ui';

/**
 * ticket 365: the right-click file menu for any element. `ref` goes on the element, `onContextMenu` on the same element, `menu` anywhere in
 * the tree (it renders nothing until opened). The entries come from `fileMenu(...)`, so every surface offers the same rows.
 */
export function useFileMenu<T extends HTMLElement>(entries: () => MenuEntry[], label: string): { ref: RefObject<T | null>; onContextMenu(e: MouseEvent): void; /** ticket 1764: open it from a ⋯ button too. */ show(): void; menu: ReactNode } {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  return {
    ref,
    onContextMenu: (e) => { e.preventDefault(); setOpen(true); },
    show: () => setOpen(true),
    menu: open ? <DropdownMenu label={label} entries={entries()} anchorRef={ref} open onOpenChange={setOpen} /> : null,
  };
}
