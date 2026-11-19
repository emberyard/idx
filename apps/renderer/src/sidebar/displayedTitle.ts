import { DEFAULT_SESSION_TITLE, LAYOUT, resolveAboutChars } from '#config';
import type { Message, Session } from '../host/rpc';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useSimpler } from '../store/labs';
import { sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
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
  // A placeholder name ("New chat") stays that name in the header and the row. The first message stays in the hover.
  if (stored === DEFAULT_SESSION_TITLE) return stored;
  const named = rowTitleFor(session, stored, messages);
  const about = opts.about && opts.wide ? aboutLine(session, messages, opts.chars) : '';
  return about && aboutPlacement(session) === 'title' ? withLabelTicket(session, about) : named;
}

export function useDisplayedChatTitle(session: Pick<Session, 'title' | 'titleSource' | 'smart' | 'preview' | 'titleFull' | 'pinned' | 'labels'>, messages: readonly Message[] | undefined): string {
  const simpler = useSimpler();
  const rowLineOn = usePrefs((p) => p.rowLine !== false);
  const legacyAboutOn = usePrefs((p) => p.chatAboutLine !== false);
  const about = simpler ? rowLineOn : legacyAboutOn;
  const chars = usePrefs((p) => resolveAboutChars(p.chatAboutChars));
  const wide = useMediaQuery(`(min-width: ${LAYOUT.wide.minWidth}px)`);
  return displayedChatTitle(session, messages, { about, wide, chars });
}
