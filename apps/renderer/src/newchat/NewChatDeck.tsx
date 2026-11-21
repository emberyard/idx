import { HomeBoard } from './HomeBoard';

/**
 * Design v5: under the New chat box there is ONE section, Recent. No task starters and no "Start in" folder chips: the folder is chosen in the strip
 * above the message box, and a task is typed.
 */
export function NewChatDeck() {
  return (
    <div data-new-chat-deck className="flex w-full flex-col">
      <HomeBoard />
    </div>
  );
}
