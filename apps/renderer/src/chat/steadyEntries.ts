import type { MutableRefObject } from 'react';
import type { MenuEntry } from '../ui';

/**
 * ticket 2023: while a chat menu is open no row moves. The host answers and the chat changes meanwhile (it counts as read, its turn ends, another terminal
 * conversation is found), and a row that came in above the pointer turned a click into its neighbour ("Start fresh with notes" for "Find the terminal
 * conversation"). `first` is the menu as it opened: its rows keep their places with today's words, one that no longer applies stays dimmed, a new one comes last.
 */
export function steadyEntries(first: readonly MenuEntry[], now: readonly MenuEntry[]): MenuEntry[] {
  const byId = new Map(now.map((e) => [e.id, e]));
  const had = new Set(first.map((e) => e.id));
  return [
    ...first.map((e) => byId.get(e.id) ?? (e.kind === 'item' ? { ...e, disabled: true } : e)),
    ...now.filter((e) => e.kind === 'item' && !had.has(e.id)),
  ];
}

/** The same, from a menu's own render: `asOpened` (a ref, null while closed) remembers the rows it shows. */
export function steadyWhileOpen(asOpened: MutableRefObject<readonly MenuEntry[] | null>, open: boolean, build: () => MenuEntry[]): MenuEntry[] {
  if (!open) { asOpened.current = null; return []; }
  const now = build();
  // kept as shown, so two rows that come late stay in the order they came
  asOpened.current = asOpened.current ? steadyEntries(asOpened.current, now) : now;
  return [...asOpened.current];
}
