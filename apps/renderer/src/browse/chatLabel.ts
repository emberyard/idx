import type { Session } from '../host/rpc';
import { compactTime } from '../lib/format';
import { chatPreview, chatSecondary as secondaryOf } from '../store/chatTitles';

/** A chat's preview (first user message, from the host's `preview`). */
export const previewOf = (x: Session | undefined): string => (x ? chatPreview(x) : '');

/**
 * ticket 76: the second line that tells chats apart ("hi", "hi"…): the preview when it says more than the title, else
 * (only for a title shared with other rows) a compact time. A unique title with nothing more to say gets none.
 */
export function chatSecondary(c: { title: string; session: Session | undefined; lastAt: number }, now: number, duplicate: boolean): string {
  const row = { id: c.session?.id ?? c.title, title: c.title, preview: c.session?.preview, lastEventAt: c.lastAt };
  const s = secondaryOf(row, now);
  const time = s === compactTime(c.lastAt, now);
  // ticket 82: the browser row is wide; show the whole stored preview (CSS ellipsizes it), not the sidebar's short cut.
  if (!time) return previewOf(c.session) || s;
  return duplicate ? s : '';
}
