import { screen } from '@testing-library/react';

/** ticket 1953: the chat settings panel opens from the header chip (a chat with no message box); "+" no longer holds it. */
export async function openChatOptions(user: { click: (e: Element) => Promise<void> }): Promise<HTMLElement> {
  await user.click(await screen.findByTestId('chat-settings-chip'));
  return screen.getByTestId('chat-settings-popover');
}
