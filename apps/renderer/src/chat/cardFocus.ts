import { useCallback, useRef } from 'react';
import { APPROVALS } from '#config';

/**
 * ticket 384: an approval card must never take the keyboard from whatever the user is doing (typing in the composer).
 * Nothing here moves focus onto an answer button; a card only takes focus when nothing at all has it, and it takes it
 * on the card itself, never on Allow.
 */

/** True when no control has focus (the page body), or focus is already inside a card. */
export function focusIsIdle(doc: Document = document): boolean {
  const a = doc.activeElement;
  return a === null || a === doc.body || a === doc.documentElement || (a instanceof HTMLElement && a.closest('[data-permission-card],[data-ship-card]') !== null);
}

/** Focus the card around `inner` (not a button) only when nothing else has focus. */
export function focusCardIfIdle(inner: HTMLElement | null | undefined): void {
  if (!inner || !focusIsIdle()) return;
  inner.closest<HTMLElement>('[data-permission-card],[data-ship-card]')?.focus({ focusVisible: false, preventScroll: true });
}

/** The user deliberately closed something inside the card (a reason box): put focus back on the card, not on a button. */
export function refocusCard(inner: HTMLElement | null | undefined): void {
  inner?.closest<HTMLElement>('[data-permission-card],[data-ship-card]')?.focus({ focusVisible: false });
}

/**
 * `armed()` turns true APPROVALS.armMs after the card (or its request id) first rendered. Until then a keyboard press
 * (a click with `detail === 0`, or a 1/2/3 key) answers nothing.
 */
export function useArmed(id: string): () => boolean {
  const since = useRef({ id, at: Date.now() });
  if (since.current.id !== id) since.current = { id, at: Date.now() };
  return useCallback(() => Date.now() - since.current.at >= APPROVALS.armMs, []);
}

/** Wrap a click handler: a mouse click always counts; a keyboard-made click counts once the card is armed. */
export function guardKeyboard(armed: () => boolean, fn: () => void): (e: { detail: number }) => void {
  return (e) => { if (e.detail === 0 && !armed()) return; fn(); };
}
