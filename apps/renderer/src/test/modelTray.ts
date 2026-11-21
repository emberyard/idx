import { MODEL_SWITCHER } from '#config';
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/**
 * v5: opens the one model picker from the model chip (a floating panel anchored to it) and shows every row of the agent in front ("All <agent> models").
 * The agent half of the chip is gone: an `Agent: …` chip name now opens the same panel from the model chip.
 */
export async function openModelTray(user: UserEvent, chip: string | RegExp = /^Model: /): Promise<HTMLElement> {
  if (!screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })) {
    const agentChip = typeof chip === 'string' ? chip.startsWith('Agent:') : chip.source.startsWith('^Agent');
    const wanted = agentChip ? /^Model: / : chip;
    await user.click(await screen.findByRole('button', { name: wanted }));
  }
  const tray = await screen.findByRole('dialog', { name: MODEL_SWITCHER.copy.label });
  const all = within(tray).queryByRole('button', { name: /^All .* models$/ });
  if (all) await user.click(all);
  return tray;
}

/** The model rows of an open tray, as drawn (each row's whole text). */
export const trayRows = (tray: HTMLElement): HTMLElement[] => within(tray).queryAllByRole('option');
export const trayRow = (tray: HTMLElement, name: string | RegExp): HTMLElement => within(tray).getByRole('option', { name: typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : name });

/** Opens the panel from the model chip and picks an agent's (or account's) row in the left column. */
export async function pickAgent(user: UserEvent, name: RegExp): Promise<void> {
  const tray = await openModelTray(user);
  await user.click(within(tray).getByRole('button', { name }));
}
