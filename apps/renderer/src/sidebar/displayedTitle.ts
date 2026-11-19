import type { Message, Session } from '../host/rpc';
import { sessionLabel } from '../store/selectors';
import { aboutLine, aboutPlacement, withLabelTicket } from './aboutLine';
import { rowTitleFor } from './rawTitle';

/**
 * Ticket 1183 R3-03: the name a chat wears in the sidebar and in the header.
 * A title that is only the first prompt (not pinned, not renamed, not from the CLI) is replaced by what was asked.
 * The header used to read `session.title` alone, so after Edit and resend it kept the source chat's name while the
 * selected row showed the new prompt.
 */
export function displayedChatTitle(
  session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>,
  messages: readonly Message[] | undefined,
  opts: { about: boolean; wide: boolean; chars: number },
): string {
  const named = rowTitleFor(session, sessionLabel(session), messages);
  const about = opts.about && opts.wide ? aboutLine(session, messages, opts.chars) : '';
  return about && aboutPlacement(session) === 'title' ? withLabelTicket(session, about) : named;
}

/**
 * The header name. Always the chat's own name, at every window width.
 * The about-line settings (what was asked, and how many characters) apply in the sidebar only.
 */
export function headerChatTitle(
  session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>,
  messages: readonly Message[] | undefined,
): string {
  return rowTitleFor(session, sessionLabel(session), messages);
}

export function useDisplayedChatTitle(session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>, messages: readonly Message[] | undefined): string {
  return headerChatTitle(session, messages);
}
