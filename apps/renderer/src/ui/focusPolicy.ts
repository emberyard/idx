/**
 * ticket 1882: the app never moves focus away from someone who is typing. Every focus move that is not the direct, immediate result of a
 * press goes through here; a press's own move (a dialog opened by a click, ⌘T in the same tick) still calls `.focus()` itself.
 *
 *  - delayed (after a host call, a frame, a timer): take `focusAsk()` when the person asks, and move only if they have not pressed a key
 *    or clicked since;
 *  - unasked (a card arrives, a view mounts or changes by itself): never while focus is in a text field or a terminal. A command press
 *    (a click elsewhere, a ⌘ / ⌃ shortcut) lets the view it opened take focus for `FOCUS_KEYS.commandMs`, until the person types again.
 *
 * A Browser page is its own view: an element focusing itself here never takes the keyboard from it.
 */
import { useEffect, useRef } from 'react';
import { FOCUS_KEYS } from '#config';

let presses = 0;
let commandAt = Number.NEGATIVE_INFINITY;

const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image']);
/** True for a place keystrokes are written into: a text field, an editable region, a terminal (xterm's input is a textarea). */
export function isTypingPlace(el: Element | EventTarget | null | undefined): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) return !NOT_TEXT.has(el.type) && !el.readOnly && !el.disabled;
  return el.isContentEditable || el.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** Keys that edit or move inside text: with ⌘ or ⌃ they are still typing. */
const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'backspace', 'delete']);
/** ⌃ keys a text field uses for itself (the Mac's line editing). */
const CTRL_EDIT_KEYS = new Set(['b', 'd', 'e', 'f', 'h', 'k', 'n', 'p', 't', 'u', 'w']);
const BARE = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock']);

function isCommandKey(e: KeyboardEvent): boolean {
  if (!isTypingPlace(e.target)) return true;
  const k = e.key.toLowerCase();
  // Enter in a one-line box picks or submits (the palette, a rename); in a message box it sends what was typed.
  if (k === 'enter' && e.target instanceof HTMLInputElement) return true;
  if (EDIT_KEYS.has(k)) return false;
  if (e.metaKey) return true;
  // In a terminal every ⌃ key belongs to the shell.
  return e.ctrlKey && !CTRL_EDIT_KEYS.has(k) && !(e.target as HTMLElement).closest('.xterm');
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.repeat || BARE.has(e.key)) return;
    presses += 1;
    commandAt = isCommandKey(e) ? Date.now() : Number.NEGATIVE_INFINITY;
  }, true);
  window.addEventListener('pointerdown', (e) => {
    presses += 1;
    commandAt = isTypingPlace(e.target) ? Number.NEGATIVE_INFINITY : Date.now();
  }, true);
}

/** A command from the menu bar is a press that the page never sees as a key or a click. */
export function noteCommandPress(): void {
  presses += 1;
  commandAt = Date.now();
}

export interface FocusAsk {
  /** The person has pressed a key or clicked since this was asked. */
  movedOn(): boolean;
}
export function focusAsk(): FocusAsk {
  const at = presses;
  return { movedOn: () => presses !== at };
}

/** `asked`: a delayed result of the person's press. Without it the move is unasked. */
export function mayMoveFocus(asked?: FocusAsk, doc: Document = document): boolean {
  if (asked) return !asked.movedOn();
  return !isTypingPlace(doc.activeElement) || Date.now() - commandAt <= FOCUS_KEYS.commandMs;
}

/** Focus `el` if the rule allows it. Returns whether it moved. */
export function moveFocus(el: HTMLElement | null | undefined, asked?: FocusAsk, options: FocusOptions = { preventScroll: true }): boolean {
  if (!el || !mayMoveFocus(asked, el.ownerDocument)) return false;
  el.focus(options);
  return true;
}

let requested: { nonce: number; ask: FocusAsk } | null = null;
/** The store asked for the message box (`composerFocus` went up): remembered for a box that mounts later. */
export function noteFocusRequest(nonce: number): void {
  requested = { nonce, ask: focusAsk() };
}

/**
 * The message box's (and the terminal Start card's) answer to `composerFocus`. A change while it is on screen is the request itself.
 * A box that mounts after the request takes focus only if the person has done nothing since, or if nobody is typing anywhere.
 */
export function useFocusRequest(nonce: number, enabled: boolean, take: () => void): void {
  const seen = useRef(0);
  const mounting = useRef(true);
  useEffect(() => {
    const first = mounting.current;
    mounting.current = false;
    const fresh = nonce !== seen.current;
    seen.current = nonce;
    if (!fresh || nonce <= 0 || !enabled) return;
    if (first && !(requested?.nonce === nonce && !requested.ask.movedOn()) && !mayMoveFocus()) return;
    take();
  }, [nonce, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function resetFocusPolicyForTests(): void {
  presses = 0;
  commandAt = Number.NEGATIVE_INFINITY;
}
