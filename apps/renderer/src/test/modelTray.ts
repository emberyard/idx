import { MODEL_SWITCHER } from '#config';
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** ticket 1266: opens the one model picker from the status row and shows every row of the agent in front (Show all). */
export async function openModelTray(user: UserEvent, chip: string | RegExp = /^Model: /): Promise<HTMLElement> {
  if (!screen.queryByRole('region', { name: MODEL_SWITCHER.copy.label })) await user.click(await screen.findByRole('button', { name: chip }));
  const tray = await screen.findByRole('region', { name: MODEL_SWITCHER.copy.label });
  const all = within(tray).queryByRole('button', { name: /^Show all/ });
  if (all) await user.click(all);
  return tray;
}

/** The model rows of an open tray, as drawn (each row's whole text). */
export const trayRows = (tray: HTMLElement): HTMLElement[] => within(tray).queryAllByRole('option');
export const trayRow = (tray: HTMLElement, name: string | RegExp): HTMLElement => within(tray).getByRole('option', { name: typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : name });

/** Opens the tray from the agent half of the chip and picks an agent's (or account's) rail row. */
export async function pickAgent(user: UserEvent, name: RegExp): Promise<void> {
  const tray = await openModelTray(user, /^Agent: /);
  await user.click(within(tray).getByRole('button', { name }));
}
