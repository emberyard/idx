/**
 * ticket 1374: the closing rules every tab strip shares (Terminal, Browser strip and side list, Opened, Agents). Pure, so the menu, the overflow
 * control and the ⌥⌘W key all agree on which tabs go.
 */

export type CloseWhich = 'others' | 'right' | 'all';

/** A tab as the closing rules see it. A pinned tab survives Close others / to the right / all (only its own Close removes it). */
export interface ClosableTab { id: string; pinned?: boolean }

/** Which tabs a close-many closes, in strip order. `pivot` is the tab the menu was opened on (the tab in front for the overflow control and the key). */
export function tabsToClose<T extends ClosableTab>(tabs: readonly T[], pivot: string, which: CloseWhich): T[] {
  const at = tabs.findIndex((t) => t.id === pivot);
  const pool = which === 'all' ? tabs : at < 0 ? [] : which === 'others' ? tabs.filter((t) => t.id !== pivot) : tabs.slice(at + 1);
  return pool.filter((t) => !t.pinned);
}

/** Which close-many rows can do something from `pivot` (a row that would close nothing is left out of the menu). */
export function closeManyRows(tabs: readonly ClosableTab[], pivot: string): Record<CloseWhich, boolean> {
  return {
    others: tabsToClose(tabs, pivot, 'others').length > 0,
    right: tabsToClose(tabs, pivot, 'right').length > 0,
    all: tabsToClose(tabs, pivot, 'all').length > 0,
  };
}

/**
 * How many of `ids` would lose something if closed now (a terminal still running a command). `loses` answers per tab; one that cannot be read
 * counts as losing nothing, the same as the single close (which closes at once when the host does not answer).
 */
export async function lossCount(ids: readonly string[], loses: (id: string) => boolean | Promise<boolean>): Promise<number> {
  const answers = await Promise.all(ids.map((id) => Promise.resolve().then(() => loses(id)).then((v) => !!v, () => false)));
  return answers.filter(Boolean).length;
}

/*
 * ⌥⌘W: close every tab of the strip that has focus. Each strip registers its "close all" under a scope id and marks its DOM with
 * `data-tab-close-scope`; the key looks up the focused element's nearest scope. No focused strip: nothing happens.
 */
const scopes = new Map<string, () => void>();

export function registerCloseAllScope(scope: string, fn: () => void): () => void {
  scopes.set(scope, fn);
  return () => { if (scopes.get(scope) === fn) scopes.delete(scope); };
}

/** Runs "close all" for the strip holding `el`; false when `el` is in no strip. */
export function closeAllInFocusedStrip(el: Element | null): boolean {
  const scope = el?.closest('[data-tab-close-scope]')?.getAttribute('data-tab-close-scope');
  const fn = scope ? scopes.get(scope) : undefined;
  if (!fn) return false;
  fn();
  return true;
}
