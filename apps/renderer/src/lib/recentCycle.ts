/**
 * ⌃Tab / ⌃⇧Tab: cycle this window's projects by how recently they were used, like ⌘Tab for apps. One hold of ⌃ walks
 * the same snapshot (so it does not reshuffle under you); releasing ⌃ ends the walk and the project you land on becomes
 * the most recent. Pure helpers; the key wiring is in useGlobalShortcuts.
 */
export function recentOrder(mru: readonly string[], tabs: readonly string[]): string[] {
  const inTabs = new Set(tabs);
  const seen = mru.filter((id, i) => inTabs.has(id) && mru.indexOf(id) === i);
  return [...seen, ...tabs.filter((id) => !seen.includes(id))];
}

export function touchMru(mru: readonly string[], id: string): string[] {
  return [id, ...mru.filter((x) => x !== id)];
}

/** The index in `snapshot` (most recent first) a press goes to: forward = older (1 on the first press), back = the oldest. */
export function nextRecent(length: number, cursor: number, dir: 1 | -1): number {
  if (length === 0) return 0;
  return (cursor + dir + length) % length;
}
