import type { MenuEntry } from './DropdownMenu';

/**
 * ticket 639 (menus audit, ticket 635): the rules every action menu follows, whatever object it is for (chat, project, panel, file, link,
 * list). A pure pass over the entries a builder made, so builders stay plain lists:
 * - a row that cannot work here now is left out (no dimmed rows with reasons; ticket 632 reversed ticket 473's "dimmed, never gone");
 *   a submenu left with no rows goes too;
 * - separators never double up, lead or dangle;
 * - one line per row: a row's description becomes its tooltip (hover text and accessible description).
 * Pickers (model, mode, width…) are choices, not action menus, and do not use this.
 */
export function menuModel(entries: readonly MenuEntry[]): MenuEntry[] {
  return oneLine(tidyMenu(entries));
}

/** Leaves out rows that cannot work (disabled) and empty submenus; tidies separators. */
export function tidyMenu(entries: readonly MenuEntry[]): MenuEntry[] {
  const keep = (list: readonly MenuEntry[]): MenuEntry[] => list.flatMap((e): MenuEntry[] => {
    if (e.kind !== 'item') return [e];
    if (e.disabled && !e.stays) return [];
    if (e.submenu) {
      const sub = tidySeparators(keep(e.submenu));
      return sub.some((x) => x.kind === 'item') ? [{ ...e, submenu: sub }] : [];
    }
    return [e];
  });
  return tidySeparators(keep(entries));
}

/** One line per row: a row's description becomes its tooltip, in submenus too. */
export function oneLine(list: readonly MenuEntry[]): MenuEntry[] {
  return list.map((e) => {
    if (e.kind !== 'item') return e;
    const { description, ...rest } = e;
    return { ...rest, ...(description ? { tooltip: description } : {}), ...(e.submenu ? { submenu: oneLine(e.submenu) } : {}) };
  });
}

/** The rows a menu shows at its top level (what the 12-row cap counts). */
export const topRows = (entries: readonly MenuEntry[]): number => entries.filter((e) => e.kind === 'item').length;

function tidySeparators(rows: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of rows) {
    if (e.kind === 'separator' && (out.length === 0 || out[out.length - 1]!.kind === 'separator')) continue;
    out.push(e);
  }
  while (out.length > 0 && out[out.length - 1]!.kind === 'separator') out.pop();
  return out;
}

/** The row with this id anywhere in the menu, submenus included (depth-first). */
export function findMenuEntry(entries: readonly MenuEntry[], id: string): Extract<MenuEntry, { kind: 'item' }> | undefined {
  for (const e of entries) {
    if (e.kind !== 'item') continue;
    if (e.id === id) return e;
    const hit = e.submenu ? findMenuEntry(e.submenu, id) : undefined;
    if (hit) return hit;
  }
  return undefined;
}
