import { storedTitle } from '@idx/protocol/chat-facts';
import type { Message, Session } from '../host/rpc';
import { sessionLabel } from '../store/selectors';
import { rowTitleFor } from './rawTitle';

/**
 * The name a chat wears in the sidebar row and in the header.
 * It is the stored name. A raw id (a worktree hash the CLI left as the title) becomes the first ask.
 * Width never swaps the name for the message text.
 */
export function displayedChatTitle(
  session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>,
  messages: readonly Message[] | undefined,
  _opts?: { about: boolean; wide: boolean; chars: number },
): string {
  return storedTitle(rowTitleFor(session, sessionLabel(session), messages), sessionLabel(session));
}

/** Header and window chrome. The same string as the sidebar row. */
export function useDisplayedChatTitle(session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>, messages: readonly Message[] | undefined): string {
  return displayedChatTitle(session, messages);
}
