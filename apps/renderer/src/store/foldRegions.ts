import { useEffect, useRef } from 'react';

/**
 * ticket 252: Expand all (⌥⌘E) and Collapse all (⇧⌥⌘E) act on the list that has focus (the sidebar's projects, the Files tree, the Diff
 * files) and otherwise on this chat's steps. A list marks its container `data-fold-region="<name>"` and registers what the two keys do.
 */
interface Region { expand(): void; collapse(): void }
const regions = new Map<string, Region>();

/** Registers a region for as long as the component is mounted; the handlers may change on every render. */
export function useFoldRegion(name: string, handlers: Region): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    regions.set(name, { expand: () => latest.current.expand(), collapse: () => latest.current.collapse() });
    return () => { regions.delete(name); };
  }, [name]);
}

/** Runs Expand all (`open`) or Collapse all in the focused region; false when focus is not inside one (the caller acts on the chat). */
export function runFoldAllInRegion(open: boolean, from: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  // ticket 1769: focus anywhere in the sidebar (heading, footer, a chat row) folds the project sections; the chat's steps keep the keys when focus is in a chat.
  const name = from?.closest('[data-fold-region]')?.getAttribute('data-fold-region') ?? (from?.closest('nav[data-sidebar-edge]') ? 'sidebar' : undefined);
  const region = name ? regions.get(name) : undefined;
  if (!region) return false;
  if (open) region.expand(); else region.collapse();
  return true;
}
