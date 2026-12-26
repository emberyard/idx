import { act, fireEvent } from '@testing-library/react';

/** ticket 2036: an agent's own settings open from its ⋯ menu ("More"). */
async function openAgentMore(): Promise<void> {
  for (const card of document.querySelectorAll('[data-cli-card]')) {
    if (!card.querySelector('[data-cli-card-more][hidden]')) continue;
    const trigger = card.querySelector<HTMLButtonElement>('header button[aria-label$="agent: more"]');
    if (!trigger) continue;
    await act(async () => { fireEvent.click(trigger); });
    const more = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((e) => e.textContent === 'More');
    if (more) await act(async () => { fireEvent.click(more); });
  }
}

/** IDX-1680: Settings rows cut from a page's default view live in closed Advanced folds; open every one (and any fold it reveals). */
export async function openFolds(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await openAgentMore();
    const closed = document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false]');
    if (closed.length === 0) return;
    for (const t of closed) await act(async () => { t.click(); });
  }
}

/** IDX-1680: rows merged into a list row mount only when its Show button is pressed; open every list. */
export async function openLists(): Promise<void> {
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-list-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
}
