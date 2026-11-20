import { DEFAULT_SESSION_TITLE } from '#config';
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
  const stored = sessionLabel(session);
  const named = rowTitleFor(session, stored, messages);
  const about = opts.about && opts.wide ? aboutLine(session, messages, opts.chars) : '';
  return about && aboutPlacement(session) === 'title' ? withLabelTicket(session, about) : named;
}

/**
 * The header shows the chat's name only, at every window width: never the first-ask-to-latest-ask line the wide
 * sidebar row uses. A placeholder name stays the placeholder; the first message stays in the hover.
 */
export function headerChatTitle(
  session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>,
  messages: readonly Message[] | undefined,
): string {
  const stored = sessionLabel(session);
  if (stored === DEFAULT_SESSION_TITLE) return stored;
  return displayedChatTitle(session, messages, { about: false, wide: false, chars: 0 });
}
