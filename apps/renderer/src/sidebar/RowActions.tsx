import type { DragEvent, MouseEvent, ReactNode, Ref } from 'react';
import { cn } from '../lib/cn';
import { CHAT_DRAG_MIME, setDraggedChat } from '../store/columns';
import { reorderDrag } from './reorder';
import { dragSlop } from '../lib/clickSlop';
import { DropdownMenu, IconButton, type MenuEntry, Reveal, Tooltip } from '../ui';
import { MoreIcon, NewChatIcon } from '../ui/icons';
import { ROW_MENU_GAP } from './geometry';

export const OPEN_NEW_COLUMN = 'Open beside';

/**
 * ticket 66: a sidebar / home row's hover actions: a project's "+" (new chat) and the ⋯ menu (also the row's right-click menu).
 * ticket 565: no "open in new window / tab" button lives on a row any more (it was clicked by mistake); that action is in the menu
 * (placeMenu for a project, the one chat-actions builder for a chat), ⌘-click, the drag-out and ⌘K. Opacity only (design language §7.0).
 * ticket 1744: a project header has exactly two right-hand slots, [New chat +] [⋯], both always in the layout at the same x on every row; only the ⋯ fades in
 * (opacity, never layout). The "all chats" button that used to appear on hover is gone: View all chats sits at the end of the list and the All chats page is one click away.
 */
export function RowActions({ label, newChat, menuOpen, onMenuOpenChange, entries, dotsRef, className, inRow = false }: {
  label: string;
  /** ticket 382: a project row's second action (a new chat in it): on hover and focus only (ticket 1757: it sits in R2, over the quiet mark). */
  newChat?: { label: string; keys?: string | undefined; run: () => void; icon?: ReactNode; /** Another row kind's second action (put aside, reviewed, a parent's fold). */ testId?: string; /** It folds what is under the row. */ expanded?: boolean } | undefined;
  menuOpen: boolean;
  onMenuOpenChange(open: boolean): void;
  entries: () => MenuEntry[];
  dotsRef?: Ref<HTMLButtonElement> | undefined;
  className?: string | undefined;
  /** The actions sit in a kit `Row`'s trailing slot with `trailingOverlay`: two fixed cells over the row's R2 and R1 columns (ticket 1757); they reserve no room at rest. */
  inRow?: boolean;
}) {
  const newChatButton = newChat ? (
    <Tooltip label={newChat.label} {...(newChat.keys ? { keys: newChat.keys } : {})}>
      <IconButton label={newChat.label} size="xs" variant="quiet" {...(newChat.testId ? {} : { 'data-row-new-chat': '' })} data-testid={newChat.testId ?? 'row-new-chat'} aria-expanded={newChat.expanded} onClick={newChat.run}>{newChat.icon ?? <NewChatIcon />}</IconButton>
    </Tooltip>
  ) : null;
  const dots = (
    <DropdownMenu label={label} align={inRow ? 'start' : 'end'} {...(inRow ? { gap: ROW_MENU_GAP, width: 'wide' as const } : {})} open={menuOpen} onOpenChange={onMenuOpenChange}
      entries={menuOpen ? entries() : []}
      trigger={(p) => (
        <IconButton {...p} ref={(el: HTMLButtonElement | null) => {
          p.ref(el);
          if (typeof dotsRef === 'function') dotsRef(el);
          else if (dotsRef) (dotsRef as { current: HTMLButtonElement | null }).current = el;
        }} label={label} size="xs" variant="quiet">
          <MoreIcon />
        </IconButton>
      )} />
  );
  if (inRow) {
    // The 24 px targets are wider than their columns (16 and 28): a negative margin keeps the columns' edges the grid's, the buttons overhang into the row's padding.
    return (
      <span data-row-end-actions className="flex items-center gap-(--spacing-sidebar-r-gap)">
        {/* ticket 2030: a row with no second action takes no cell for it, so only the menu lies over the name. */}
        {newChatButton ? <Reveal as="span" shown={menuOpen} data-r2-action className="flex size-(--spacing-sidebar-r2) shrink-0 items-center justify-center [&_button]:-mx-1">{newChatButton}</Reveal> : null}
        <Reveal as="span" shown={menuOpen} data-slot="more" className="flex w-(--spacing-sidebar-r1) shrink-0 items-center justify-end [&_button]:-mr-1">{dots}</Reveal>
      </span>
    );
  }
  return (
    <Reveal as="div" shown={menuOpen} data-slot="more" className={cn('absolute right-1 top-1 flex items-center gap-0.5', className)}>
      {newChatButton}
      {dots}
    </Reveal>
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
      dragSlop.begin(e);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', title);
      // ticket 217, ticket 1273: dropped on the chat area of a wide window, the chat opens beside the focused one.
      if (chatId) { e.dataTransfer.setData(CHAT_DRAG_MIME, chatId); setDraggedChat(chatId); }
      if (reorder) reorderDrag.start(reorder.list, reorder.id);
      document.addEventListener('dragleave', onLeave);
      document.addEventListener('dragenter', onEnter);
    },
    onDrag: (e: DragEvent) => dragSlop.note(e),
    onDragEnd: (e: DragEvent) => {
      const wasClick = dragSlop.end(e);
      setDraggedChat(null);
      disarm(e);
      reorderDrag.end();
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('dragenter', onEnter);
      const outside = e.screenX < window.screenX || e.screenY < window.screenY
        || e.screenX > window.screenX + window.outerWidth || e.screenY > window.screenY + window.outerHeight;
      if (e.dataTransfer.dropEffect === 'none' && (left || outside)) onOut();
      else if (wasClick) (e.currentTarget as HTMLElement).click(); // ticket 603: a wobbling press is a click
    },
  };
}
