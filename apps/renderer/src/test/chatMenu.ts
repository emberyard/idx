import { fireEvent, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** ticket 632: Copy ▸ and More ▸ open in place inside the same menu; click each group row in turn (e.g. `openGroup(user, 'More')`). */
export async function openGroup(user: UserEvent, ...path: string[]): Promise<HTMLElement> {
  for (const name of path) await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name }));
  return screen.getByRole('menu');
}

/** The row texts of a chat menu: the top level, and what Copy ▸ / More ▸ hold (their Back row left out). Leaves the menu at the top level. */
export function menuTree(menu: HTMLElement): { top: string[]; Copy: string[]; More: string[] } {
  const texts = () => within(menu).getAllByRole('menuitem').map((i) => i.textContent ?? '');
  const tree = { top: texts(), Copy: [] as string[], More: [] as string[] };
  for (const g of ['Copy', 'More'] as const) {
    const row = within(menu).getAllByRole('menuitem').find((i) => i.textContent === g);
    if (!row) continue;
    fireEvent.click(row);
    tree[g] = texts().slice(1);
    fireEvent.click(within(menu).getAllByRole('menuitem')[0]!);
  }
  return tree;
}
