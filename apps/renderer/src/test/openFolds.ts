import { act } from '@testing-library/react';

/** IDX-1680: Settings rows cut from a page's default view live in closed Advanced folds; open every one (and any fold it reveals). */
export async function openFolds(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    // An agent card's own More holds its path and settings.
    const closed = document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false], [data-testid="cli-card-more"][aria-expanded=false]');
    if (closed.length === 0) return;
    for (const t of closed) await act(async () => { t.click(); });
  }
}

/** IDX-1680: rows merged into a list row mount only when its Show button is pressed; open every list. */
export async function openLists(): Promise<void> {
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-list-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
}
