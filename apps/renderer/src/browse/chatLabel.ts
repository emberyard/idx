import { LISTS } from '#config';
import type { Session } from '../host/rpc';

/** A chat's preview text when the host provides one (first user message). Seam: replaced by store/chatTitles on merge. */
export const previewOf = (x: Session | undefined): string => ((x as (Session & { preview?: string }) | undefined)?.preview ?? '').trim();
/** Tells same-titled chats ("hi", "hi") apart: the preview when there is one, else a compact time. */
export function chatSecondary(c: { title: string; session: Session | undefined; lastAt: number }, _now: number, duplicate: boolean): string {
  const p = previewOf(c.session);
  if (p && p.toLowerCase() !== c.title.toLowerCase()) return p.slice(0, LISTS.previewChars);
  if (!duplicate) return '';
  return new Date(c.lastAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

