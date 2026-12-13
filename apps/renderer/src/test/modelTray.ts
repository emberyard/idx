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
  // ticket 1573: every agent group with a long list has its own "All N models" in its heading.
  for (const all of within(tray).queryAllByRole('button', { name: /^All .* models$/ })) await user.click(all);
  return tray;
}

/** The model rows of an open tray, as drawn (each row's whole text). */
export const trayRows = (tray: HTMLElement): HTMLElement[] => within(tray).queryAllByRole('option');
export const trayRow = (tray: HTMLElement, name: string | RegExp): HTMLElement => within(tray).getByRole('option', { name: typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : name });

/**
 * Picks the harness named like `name` (ticket 1707: the Harness picker is its own word; the Model picker lists one harness). A started chat
 * keeps its harness, so it falls back to the model list's group of that name (a search there still reaches every harness).
 */
export async function pickAgent(user: UserEvent, name: RegExp): Promise<void> {
  const open = screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label });
  if (open) await user.keyboard('{Escape}');
  await user.click(await screen.findByRole('button', { name: /^Harness: / }));
  const picker = await screen.findByRole('dialog', { name: 'Harness' });
  const row = within(picker).queryAllByRole('radio').find((r) => r.hasAttribute('data-harness-row') && name.test((r.textContent ?? '').trim()));
  if (!row) throw new Error(`no harness named ${name} in the Harness picker`);
  await user.click(row);
}
