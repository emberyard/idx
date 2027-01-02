import type { DragEvent, MouseEvent } from 'react';
import { dragSlop } from '../lib/clickSlop';
import { CHAT_DRAG_MIME, NEW_CHAT_DRAG, setDraggedChat } from '../store/columns';

const CONTROL = 'button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="tab"]';
const TYPING = 'input, textarea, [contenteditable="true"]';
/** A menu or dialog the header opened draws elsewhere, and React still hands its events up to the header: those are not the header's. */
const own = (e: { currentTarget: HTMLElement; target: EventTarget }): HTMLElement | null => (e.target instanceof HTMLElement && e.currentTarget.contains(e.target) ? e.target : null);

/** What the press landed on. One press at a time; kept here because the press itself (it focuses the chat) redraws the header. */
let pressed: HTMLElement | null = null;

/**
 * An open chat's header as its grip: drag it to place the chat somewhere else in the view, double-click its empty part to fill the view.
 * Armed on press only (like a sidebar row), and a press that merely wobbled is still the click it was meant to be.
 */
export function headerGrip(chat: string | null, title: string, onFill: () => void) {
  return {
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      const at = own(e);
      if (!at) return;
      pressed = at;
      e.currentTarget.draggable = e.button === 0 && !at.closest(TYPING);
    },
    onMouseUp: (e: MouseEvent<HTMLElement>) => { e.currentTarget.draggable = false; },
    onDragStart: (e: DragEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      dragSlop.begin(e);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', title);
      e.dataTransfer.setData(CHAT_DRAG_MIME, chat ?? NEW_CHAT_DRAG);
      setDraggedChat(chat ?? NEW_CHAT_DRAG, true);
    },
    onDrag: (e: DragEvent<HTMLElement>) => { if (e.target === e.currentTarget) dragSlop.note(e); },
    onDragEnd: (e: DragEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      setDraggedChat(null);
      e.currentTarget.draggable = false;
      if (dragSlop.end(e)) pressed?.closest<HTMLElement>(CONTROL)?.click();
    },
    onDoubleClick: (e: MouseEvent<HTMLElement>) => { const at = own(e); if (at && !at.closest(CONTROL)) onFill(); },
  };
}
