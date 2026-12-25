import { storedTitle } from '@idx/protocol/chat-facts';
import type { Message, Session } from '../host/rpc';
import { sessionLabel } from '../store/selectors';
import { rowTitleFor } from './rawTitle';

type TitleFields = Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>;

/**
 * The name a chat wears in the sidebar row and in the header (one title model).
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

/**
 * ticket 2030: a sidebar row never shows the host's short form of a name. When the stored name was cut ("…") and nobody renamed the chat, the row
 * shows the whole one and lets its own two or three lines say "…" only when even that does not fit.
 */
export function wholeTitle(session: Pick<Session, 'titleSource' | 'titleFull'>, shown: string): string {
  return session.titleSource !== 'user' && session.titleFull && shown.endsWith('\u2026') ? session.titleFull : shown;
}
