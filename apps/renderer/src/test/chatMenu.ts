import { CHAT_MENU } from '#config';
import { type BoundFunctions, fireEvent, type queries, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import { useChatPalette } from '../chat/paletteChat';

/**
 * ticket 1600: the chat menu is short (This chat, View, Work, Panels) and ends with All actions..., which opens the command palette on that chat's
 * actions. `openAll` clicks that row (the chat menu must be open) and returns queries over the palette; its rows are `option`s.
 */
export async function openAll(user: UserEvent): Promise<BoundFunctions<typeof queries>> {
  // A palette that was just used is still leaving (its exit motion): wait for it, or its dialog would be found and then detach.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
  await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: new RegExp(`^${CHAT_MENU.allActions}`) }));
  return within(await screen.findByRole('dialog', {}, { timeout: 15_000 }));
}

/** Kept for the older call sites: any group path ('More', 'Copy') is the palette now, where the groups are flat. */
export async function openGroup(user: UserEvent, ..._path: string[]): Promise<BoundFunctions<typeof queries>> {
  return openAll(user);
}

/** The row texts of a chat menu: the top level (rows and group labels' rows), and every action the palette offers for it (`More`; `Copy` = those that start with Copy). Closes the palette again. */
export async function menuTree(menu: HTMLElement, user?: UserEvent): Promise<{ top: string[]; Copy: string[]; More: string[] }> {
  const top = within(menu).getAllByRole('menuitem').map((i) => i.textContent ?? '');
  const all = within(menu).queryByRole('menuitem', { name: new RegExp(`^${CHAT_MENU.allActions}`) });
  let More: string[] = [];
  if (all) {
    if (user) await user.click(all); else fireEvent.click(all);
    More = useChatPalette.getState().rows.map((r) => r.label);
    fireEvent.keyDown(await screen.findByRole('textbox', { name: CHAT_MENU.paletteChat }, { timeout: 15_000 }), { key: 'Escape' });
  }
  return { top, Copy: More.filter((t) => t.startsWith('Copy')), More };
}
