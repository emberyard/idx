import { CHAT_SETTINGS, COMPOSER } from '#config';
import { screen } from '@testing-library/react';

/** v5: the chat's options (what the sliders chip held) open from the "+" menu of the message box. */
export async function openChatOptions(user: { click: (e: Element) => Promise<void> }): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: COMPOSER.plusMenu }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(CHAT_SETTINGS.title) }));
  return screen.getByTestId('chat-settings-popover');
}
