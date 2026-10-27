import type { MenuEntry } from '../ui';

/**
 * ticket 632 (coordinator rule, 27 Oct): the chat menu lists only what can work for this chat right now. A row the CLI or the chat's
 * state cannot do is left out (no dimmed "explanation" rows; the reason lives where the feature does), destructive rows (Retry, Rewind,
 * Stop, Archive…) form one group at the end, and separators never double up or dangle. A pure pass over the entries, so the shared
 * menu model being designed for the whole app can replace it without touching the builders.
 */
export function tidyChatMenu(entries: readonly MenuEntry[]): MenuEntry[] {
  const keep = (list: readonly MenuEntry[]): MenuEntry[] => list.flatMap((e): MenuEntry[] => {
    if (e.kind !== 'item') return [e];
    if (e.disabled) return [];
    if (e.submenu) {
      const sub = tidySeparators(keep(e.submenu));
      return sub.some((x) => x.kind === 'item') ? [{ ...e, submenu: sub }] : [];
    }
    return [e];
  });
  const rows = keep(entries);
  const danger = rows.filter((e) => e.kind === 'item' && e.destructive);
  const rest = rows.filter((e) => !(e.kind === 'item' && e.destructive));
  return tidySeparators(danger.length > 0 ? [...rest, { kind: 'separator', id: 'sep-danger' }, ...danger] : rest);
}

function tidySeparators(rows: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of rows) {
    if (e.kind === 'separator' && (out.length === 0 || out[out.length - 1]!.kind === 'separator')) continue;
    out.push(e);
  }
  while (out.length > 0 && out[out.length - 1]!.kind === 'separator') out.pop();
  return out;
}
