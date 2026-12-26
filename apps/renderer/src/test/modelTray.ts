import { MODEL_SWITCHER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/** ticket 1707, 1953: the message box names agent, account, model and effort in ONE word; this is its accessible name. */
export const MODEL_WORD = /^Agent, account, model and effort: /;

/** The one model word once it names `name` (its visible model label; with an unread list a new chat reads "Choose model", a started one its agent, and the name says why). */
export async function findModelWord(name: string): Promise<HTMLElement> {
  const unread = name === COMPOSER_PICKERS.copy.modelUnreadName;
  const word = await screen.findByRole('button', { name: MODEL_WORD });
  if (!unread) await waitFor(() => expect(word.querySelector('[data-picker-label]')!.textContent).toBe(name));
  else await waitFor(() => expect(word.getAttribute('aria-label')).toContain(name));
  return word;
}

/** Opens the one model list from the model word and shows every row of the agents listed ("All <agent> models"). `chip` "Model: X": the word names X first. */
export async function openModelTray(user: UserEvent, chip?: string | RegExp): Promise<HTMLElement> {
  if (!screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })) {
    const word = typeof chip === 'string' && chip.startsWith('Model: ') ? await findModelWord(chip.slice('Model: '.length)) : await screen.findByRole('button', { name: MODEL_WORD });
    await user.click(word);
  }
  const tray = await screen.findByRole('dialog', { name: MODEL_SWITCHER.copy.label });
  // ticket 1573: every agent group with a long list has its own "All N models" in its heading.
  for (const all of within(tray).queryAllByRole('button', { name: /^All .* models$/ })) await user.click(all);
  return tray;
}

/** ticket 1953: the accounts of the agent in front sit behind the "Account: …" row at the foot of the model list. */
export async function openAccountList(user: UserEvent): Promise<HTMLElement> {
  if (!screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })) await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
  await user.click(await screen.findByRole('button', { name: /^Account: / }));
  return screen.findByRole('radiogroup', { name: MODEL_SWITCHER.copy.account.menuLabel });
}

/** The model rows of an open tray, as drawn (each row's whole text). */
export const trayRows = (tray: HTMLElement): HTMLElement[] => within(tray).queryAllByRole('option');
export const trayRow = (tray: HTMLElement, name: string | RegExp): HTMLElement => within(tray).getByRole('option', { name: typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : name });

/** Ticket 1953: a new chat lists every agent in the one list; picking a model of another agent's group moves the draft there. */
export async function pickAgent(user: UserEvent, name: RegExp): Promise<void> {
  const tray = await openModelTray(user);
  const group = await within(tray).findByRole('group', { name });
  await user.click(within(group).getAllByRole('option')[0]!);
  await user.keyboard('{Escape}');
}
