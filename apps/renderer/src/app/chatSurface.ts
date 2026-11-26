import type { View } from '../store/store';

/** The view a window is really showing: Settings is drawn over the page the person came from. */
export function shownView(view: View, settingsReturn: View | null | undefined): View {
  return view === 'settings' ? (settingsReturn && settingsReturn !== 'settings' ? settingsReturn : 'chat') : view;
}

/** Only a chat (or the tile grid of chats) has a panel and a Details column; every other page leaves them out and gets them back with the chat. */
export function hasChatPanel(shown: View): boolean {
  return shown === 'chat' || shown === 'tiles';
}
