import { Ellipsis, ExternalLink } from 'lucide-react';
import type { DragEvent, Ref } from 'react';
import { cn } from '../lib/cn';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';

export const OPEN_OWN_WINDOW = 'Open in own window';

/**
 * ticket 66: a sidebar / home row's hover actions: "Open in own window" (visible on hover and keyboard focus) and the ⋯ menu
 * (also the row's right-click menu). Opacity only (design language §7.0).
 */
export function RowActions({ label, onOpenWindow, menuOpen, onMenuOpenChange, entries, dotsRef, className }: {
  label: string;
  onOpenWindow?: (() => void) | undefined;
  menuOpen: boolean;
  onMenuOpenChange(open: boolean): void;
  entries: () => MenuEntry[];
  dotsRef?: Ref<HTMLButtonElement> | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cn('absolute right-1 top-1 flex items-center gap-0.5 opacity-0 transition-quick group-hover:opacity-100 focus-within:opacity-100',
      menuOpen && 'opacity-100', className)}>
      {onOpenWindow ? (
        <Tooltip label={OPEN_OWN_WINDOW}>
          <IconButton label={OPEN_OWN_WINDOW} size="xs" variant="ghost-muted" onClick={onOpenWindow}><ExternalLink /></IconButton>
        </Tooltip>
      ) : null}
      <DropdownMenu label={label} align="end" open={menuOpen} onOpenChange={onMenuOpenChange}
        entries={menuOpen ? entries() : []}
        trigger={(p) => (
          <IconButton {...p} ref={(el: HTMLButtonElement | null) => {
            p.ref(el);
            if (typeof dotsRef === 'function') dotsRef(el);
            else if (dotsRef) (dotsRef as { current: HTMLButtonElement | null }).current = el;
          }} label={label} size="xs" variant="ghost-muted">
            <Ellipsis />
          </IconButton>
        )} />
    </div>
  );
}

/**
 * ticket 66: drag a chat row out of the window to open it in its own window. The drag counts as "out" when it left the
 * window (a document-level dragleave with no element under the pointer) and nothing inside took the drop.
 */
export function dragOutProps(title: string, onOut: () => void) {
  let left = false;
  const onLeave = (e: globalThis.DragEvent) => {
    if (e.relatedTarget === null && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) left = true;
  };
  const onEnter = () => { left = false; };
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      left = false;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', title);
      document.addEventListener('dragleave', onLeave);
      document.addEventListener('dragenter', onEnter);
    },
    onDragEnd: (e: DragEvent) => {
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('dragenter', onEnter);
      const outside = e.screenX < window.screenX || e.screenY < window.screenY
        || e.screenX > window.screenX + window.outerWidth || e.screenY > window.screenY + window.outerHeight;
      if (e.dataTransfer.dropEffect === 'none' && (left || outside)) onOut();
    },
  };
}
