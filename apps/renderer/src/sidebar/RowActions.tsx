import { Ellipsis, MessageSquarePlus } from 'lucide-react';
import type { DragEvent, MouseEvent, ReactNode, Ref } from 'react';
import { cn } from '../lib/cn';
import { CHAT_DRAG_MIME } from '../store/columns';
import { reorderDrag } from './reorder';
import { dragSlop } from '../lib/clickSlop';
import { DropdownMenu, IconButton, type MenuEntry, Reveal, Tooltip } from '../ui';

export const OPEN_NEW_COLUMN = 'Open beside';

/**
 * ticket 66: a sidebar / home row's hover actions: a project's "+" (new chat) and the ⋯ menu (also the row's right-click menu).
 * ticket 565: no "open in new window / tab" button lives on a row any more (it was clicked by mistake); that action is in the menu
 * (placeMenu for a project, the one chat-actions builder for a chat), ⌘-click, the drag-out and ⌘K. Opacity only (design language §7.0).
 * ticket 1744: a project header has exactly two right-hand slots, [New chat +] [⋯], both always in the layout at the same x on every row; only the ⋯ fades in
 * (opacity, never layout). The "all chats" button that used to appear on hover is gone: View all chats sits at the end of the list and the All chats page is one click away.
 */
export function RowActions({ label, newChat, newChatAlways = false, rest, menuOpen, onMenuOpenChange, entries, dotsRef, className, inRow = false }: {
  label: string;
  /** ticket 382: a project row's "+": a new chat in it (on hover and focus, so it is not repeated under every project). */
  newChat?: { label: string; keys?: string | undefined; run: () => void } | undefined;
  /** ticket 1557, ticket 1734: the New chat mark stays on screen at full strength, hover or not. Only with `inRow` and a Row that has `trailingOnHover={false}` (the column is always there, so nothing moves on hover). */
  newChatAlways?: boolean;
  /** ticket 1744: a chat row has ONE right slot, the project rows' ⋯ column: `rest` (the pinned mark, or null) shows there at rest and gives way to the ⋯ on hover or focus (opacity only). */
  rest?: ReactNode;
  menuOpen: boolean;
  onMenuOpenChange(open: boolean): void;
  entries: () => MenuEntry[];
  dotsRef?: Ref<HTMLButtonElement> | undefined;
  className?: string | undefined;
  /** ticket 1164 (K2): the actions sit in a kit `Row`'s trailing slot, which positions them and reveals them on hover or focus (pass `trailingOnHover={!menuOpen}` there so an open menu keeps them shown). */
  inRow?: boolean;
}) {
  const always = inRow && (Boolean(newChatAlways && newChat) || rest !== undefined);
  const newChatButton = newChat ? (
    <Tooltip label={newChat.label} {...(newChat.keys ? { keys: newChat.keys } : {})}>
      <IconButton label={newChat.label} size="xs" variant="quiet" data-row-new-chat data-testid="row-new-chat" onClick={newChat.run}><MessageSquarePlus /></IconButton>
    </Tooltip>
  ) : null;
  const menu = (
    <Reveal as="div" shown={menuOpen} {...(rest !== undefined ? {} : { 'data-slot': 'more' })} className={inRow ? 'flex size-control-xs shrink-0 items-center' : cn('absolute right-1 top-1 flex items-center gap-0.5', className)}
      {...(inRow && !always ? { 'data-reveal': undefined } : {})}>
      {always ? null : newChatButton}
      <DropdownMenu label={label} align="end" open={menuOpen} onOpenChange={onMenuOpenChange}
        entries={menuOpen ? entries() : []}
        trigger={(p) => (
          <IconButton {...p} ref={(el: HTMLButtonElement | null) => {
            p.ref(el);
            if (typeof dotsRef === 'function') dotsRef(el);
            else if (dotsRef) (dotsRef as { current: HTMLButtonElement | null }).current = el;
          }} label={label} size="xs" variant="quiet">
            <Ellipsis />
          </IconButton>
        )} />
    </Reveal>
  );
  return (
    <>
    {always && newChat ? <span data-slot="mid" data-always-new-chat="" className="flex size-control-xs shrink-0 items-center justify-center">{newChatButton}</span> : null}
    {/* ticket 1339: in a kit Row the Row's trailing slot is the reveal; elsewhere these actions are a kit Reveal inside the header's reveal group. */}
    {rest !== undefined ? (
      <span data-slot="more" className="inline-grid size-control-xs shrink-0 place-items-center">
        <span data-reveal-rest className="col-start-1 row-start-1 inline-flex">{rest}</span>
        <span className="col-start-1 row-start-1 inline-flex">{menu}</span>
      </span>
    ) : menu}
    </>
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
      if (chatId) e.dataTransfer.setData(CHAT_DRAG_MIME, chatId);
      if (reorder) reorderDrag.start(reorder.list, reorder.id);
      document.addEventListener('dragleave', onLeave);
      document.addEventListener('dragenter', onEnter);
    },
    onDrag: (e: DragEvent) => dragSlop.note(e),
    onDragEnd: (e: DragEvent) => {
      const wasClick = dragSlop.end(e);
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
