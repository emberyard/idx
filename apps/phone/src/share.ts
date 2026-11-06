import { PHONE_WEB } from '@idx/protocol/config-phone-web';

const KEY = PHONE_WEB.share.key;

/** Text a share sheet (or a pasted link) handed this phone. Cleared once New chat reads it. */
/** Park a line for New chat to read once. Used by a share and by a search that found nothing. */
export function stageDraft(text: string): void {
  const body = text.trim().slice(0, PHONE_WEB.share.maxChars);
  if (!body) return;
  try { window.sessionStorage.setItem(KEY, body); } catch { /* New chat still opens */ }
}

export function takeShareDraft(): string {
  try {
    const v = window.sessionStorage.getItem(KEY) ?? '';
    window.sessionStorage.removeItem(KEY);
    return v;
  } catch {
    return '';
  }
}

/**
 * A share lands on `/?text=&title=&url=` (the manifest share target). Fold it into one draft and
 * drop the query so a refresh does not start another chat with the same text.
 */
export function captureShare(loc: { href: string; search: string }): string {
  const q = new URLSearchParams(loc.search);
  const text = (q.get('text') ?? '').trim();
  const title = (q.get('title') ?? '').trim();
  const url = (q.get('url') ?? '').trim();
  if (!text && !title && !url) return '';
  const body = [title && title !== text ? title : '', text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
  try { window.sessionStorage.setItem(KEY, body.slice(0, PHONE_WEB.share.maxChars)); } catch { /* still returned for this load */ }
  try {
    const u = new URL(loc.href);
    u.search = '';
    window.history.replaceState(null, '', `${u.pathname}${u.hash || '#/new-chat'}`);
  } catch { /* the draft is enough */ }
  if (!window.location.hash || window.location.hash === '#/' || window.location.hash === '#') window.location.hash = '#/new-chat';
  return body.slice(0, PHONE_WEB.share.maxChars);
}
