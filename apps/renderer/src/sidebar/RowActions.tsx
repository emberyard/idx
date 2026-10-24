import { ACTION_COPY } from '#config';
import { Ellipsis, ExternalLink, Plus } from 'lucide-react';
import type { DragEvent, MouseEvent, Ref } from 'react';
import { cn } from '../lib/cn';
import { CHAT_DRAG_MIME } from '../store/columns';
import { reorderDrag } from './reorder';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';

export const OPEN_OWN_WINDOW = ACTION_COPY.openNewWindow;
export const OPEN_NEW_COLUMN = 'Open in new column';

/**
 * ticket 66: a sidebar / home row's hover actions: "Open in new window" (visible on hover and keyboard focus) and the ⋯ menu
 * (also the row's right-click menu). Opacity only (design language §7.0).
 */
export function RowActions({ label, onOpenWindow, openWindowLabel = OPEN_OWN_WINDOW, newChat, menuOpen, onMenuOpenChange, entries, dotsRef, className }: {
  label: string;
  onOpenWindow?: (() => void) | undefined;
  /** ticket 529: a chat row's icon pops the chat out (ACTION_COPY.popOut); a project row's opens the project's own window. */
  openWindowLabel?: string | undefined;
  /** ticket 382: a project row's "+": a new chat in it (on hover and focus, so it is not repeated under every project). */
  newChat?: { label: string; keys?: string | undefined; run: () => void } | undefined;
  menuOpen: boolean;
  onMenuOpenChange(open: boolean): void;
  entries: () => MenuEntry[];
  dotsRef?: Ref<HTMLButtonElement> | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cn('absolute right-1 top-1 flex items-center gap-0.5 opacity-0 transition-quick group-hover:opacity-100 focus-within:opacity-100',
      menuOpen && 'opacity-100', className)}>
      {newChat ? (
        <Tooltip label={newChat.label} {...(newChat.keys ? { keys: newChat.keys } : {})}>
          <IconButton label={newChat.label} size="xs" variant="ghost-muted" data-row-new-chat onClick={newChat.run}><Plus /></IconButton>
        </Tooltip>
      ) : null}
      {onOpenWindow ? (
        <Tooltip label={openWindowLabel}>
          <IconButton label={openWindowLabel} size="xs" variant="ghost-muted" onClick={onOpenWindow}><ExternalLink /></IconButton>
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
 * ticket 143: a sidebar row is draggable only while the mouse is pressed on it. Chromium leaves a draggable element's
 * text out of a text selection, so a copy of the sidebar (⌘A, ⌘C: how Rahul shares a window) dropped every project and
 * chat name and kept only the "New chat in this sandbox" rows. Armed on press, the drag works exactly as before.
 */
export const pressToDrag = {
  onMouseDown: (e: MouseEvent<HTMLElement>) => { if (e.button === 0) e.currentTarget.draggable = true; },
  onMouseUp: (e: MouseEvent<HTMLElement>) => { e.currentTarget.draggable = false; },
};
const disarm = (e: { currentTarget: EventTarget | null }) => { if (e.currentTarget instanceof HTMLElement) e.currentTarget.draggable = false; };

/**
 * ticket 66: drag a chat row out of the window to open it in its own window. The drag counts as "out" when it left the
 * window (a document-level dragleave with no element under the pointer) and nothing inside took the drop.
 */
export { disarm as disarmDrag };

export function dragOutProps(title: string, onOut: () => void, chatId?: string, reorder?: { list: string; id: string }) {
  let left = false;
  const onLeave = (e: globalThis.DragEvent) => {
    if (e.relatedTarget === null && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) left = true;
  };
  const onEnter = () => { left = false; };
  return {
    ...pressToDrag,
    onDragStart: (e: DragEvent) => {
      left = false;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', title);
      // ticket 217: dropped on the chat area of a wide window, the chat opens in a new column.
      if (chatId) e.dataTransfer.setData(CHAT_DRAG_MIME, chatId);
      if (reorder) reorderDrag.start(reorder.list, reorder.id);
      document.addEventListener('dragleave', onLeave);
      document.addEventListener('dragenter', onEnter);
    },
    onDragEnd: (e: DragEvent) => {
      disarm(e);
      reorderDrag.end();
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('dragenter', onEnter);
      const outside = e.screenX < window.screenX || e.screenY < window.screenY
        || e.screenX > window.screenX + window.outerWidth || e.screenY > window.screenY + window.outerHeight;
      if (e.dataTransfer.dropEffect === 'none' && (left || outside)) onOut();
    },
  };
}
