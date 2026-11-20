import { storedTitle } from '@idx/protocol/chat-facts';
import type { Message, Session } from '../host/rpc';
import { sessionLabel } from '../store/selectors';
import { rowTitleFor } from './rawTitle';

type TitleFields = Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>;

/**
 * The name a chat wears in the sidebar row and in the header (IDX-1234: one title model).
 * It is the stored name. A raw id (a worktree hash the CLI left as the title) becomes the first ask.
 * Width never swaps the name for the message text; the about line sits beneath the row title instead.
 */
export function displayedChatTitle(session: TitleFields, messages: readonly Message[] | undefined): string {
  return storedTitle(rowTitleFor(session, sessionLabel(session), messages), sessionLabel(session));
}

/** Header and window chrome: the same string as the sidebar row, at every window width. */
export function headerChatTitle(session: TitleFields, messages: readonly Message[] | undefined): string {
  return displayedChatTitle(session, messages);
}
