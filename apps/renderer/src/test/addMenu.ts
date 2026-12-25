import { screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/** ticket 2036: an account's check, folder and plan bars are in its Info. */
export async function openAccountInfo(user: UserEvent, name: string): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: `${name}: more` }));
  await user.click(await screen.findByRole('menuitem', { name: 'Info' }));
  return screen.findByRole('dialog');
}

/** ticket 2036: Settings ▸ Agents and accounts has one "Add" button; its menu holds Add account, Add agent and Detect all. */
export async function pickFromAdd(user: UserEvent, item: 'Add account' | 'Add agent' | 'Detect all'): Promise<void> {
  await user.click(await screen.findByTestId('accounts-add'));
  const entry = await screen.findByRole('menuitem', { name: item });
  // "Detect all" waits for the host's settings.
  await waitFor(() => expect(entry).not.toHaveAttribute('aria-disabled', 'true'));
  await user.click(entry);
}
