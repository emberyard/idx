// Ticket 569: a window state that MAIN or the host pushed (window.changed, windowState) must not be written straight back.
// The renderer persists every change of its tab strip; echoing a pushed state returns a possibly stale copy to main, which
// then drops a tab opened a moment later (main saves tab changes at once since ticket 431, so two quick changes broadcast twice).
// The store subscriber runs synchronously inside `set`, so a plain flag around the adopting `set` is exact.
let adopting = false;

/** Runs `fn` (the `set` that applies a pushed window state); the persisting subscriber sees `isAdopting()` while it runs. */
export function adoptFromMain<T>(fn: () => T): T {
  adopting = true;
  try { return fn(); } finally { adopting = false; }
}

export const isAdopting = (): boolean => adopting;
