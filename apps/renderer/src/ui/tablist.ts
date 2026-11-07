export type TabOrientation = 'horizontal' | 'vertical';

/** Left/Right on a horizontal list, Up/Down on a vertical one. Home and End jump. Null when the key is not a tab key. */
export function nextTabIndex(count: number, index: number, key: string, orientation: TabOrientation = 'horizontal'): number | null {
  if (count <= 0 || index < 0) return null;
  const prev = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
  const next = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  if (key === next) return (index + 1) % count;
  if (key === prev) return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** Arrow / Home / End. Vertical lists read `aria-orientation="vertical"`. The caller selects and focuses the returned tab. */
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
  const orientation: TabOrientation = host.getAttribute('aria-orientation') === 'vertical' ? 'vertical' : 'horizontal';
  const n = nextTabIndex(tabs.length, i, e.key, orientation);
  if (n === null) return null;
  e.preventDefault();
  return tabs[n] ?? null;
}
