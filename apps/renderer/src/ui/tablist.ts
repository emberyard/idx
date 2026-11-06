/** Horizontal tablist: Left/Right move, Home/End jump. Returns the next index, or null when the key is not a tab key. */
export function nextTabIndex(count: number, index: number, key: string): number | null {
  if (count <= 0 || index < 0) return null;
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** Arrow / Home / End on a horizontal tablist. The caller selects and focuses the returned tab. */
export function rovingTab(e: KeyboardEvent): HTMLElement | null {
  if (e.altKey || e.metaKey || e.ctrlKey) return null;
  const host = e.currentTarget;
  if (!(host instanceof Element)) return null;
  const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
  const fromFocus = document.activeElement instanceof HTMLElement && tabs.includes(document.activeElement) ? document.activeElement : null;
  const hit = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="tab"]') : null;
  const fromTarget = hit && tabs.includes(hit) ? hit : null;
  const current = fromFocus ?? fromTarget;
  const i = current ? tabs.indexOf(current) : -1;
  const n = nextTabIndex(tabs.length, i, e.key);
  if (n === null) return null;
  e.preventDefault();
  return tabs[n] ?? null;
}
