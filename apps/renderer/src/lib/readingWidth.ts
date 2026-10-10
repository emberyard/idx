import { usePrefs } from '../theme/prefs';

/**
 * Reading-column max width per the "Chat width" pref. `normal` is fluid: `chat` at minimum, a share of
 * the chat column (`chat-share`, a container-query width — the chat column is the `@container`) up to `chat-max`,
 * always centred. The transcript, the composer and the new-chat hero share it so their edges line up.
 */
export const READING_WIDTH = { normal: 'max-w-chat-fluid', wide: 'max-w-chat-wide', full: 'max-w-none' } as const;

export function useReadingWidth(): string {
  return READING_WIDTH[usePrefs((p) => p.chatWidth)];
}
