import { BROWSER_LOAD, type BrowserLoadErrorKind } from '@idx/protocol/config';

/** Ticket 524: a Chromium net error code (negative) → the kind of failure the panel explains; null = not an error (a navigation replaced this one). */
export function classifyNetError(code: number): BrowserLoadErrorKind | null {
  if (BROWSER_LOAD.ignoredCodes.includes(code)) return null;
  const [lo, hi] = BROWSER_LOAD.certRange;
  if (code >= lo && code <= hi) return 'cert';
  for (const kind of Object.keys(BROWSER_LOAD.codes) as Array<keyof typeof BROWSER_LOAD.codes>) {
    if ((BROWSER_LOAD.codes[kind] as readonly number[]).includes(code)) return kind;
  }
  return 'other';
}

/**
 * Runs inside the page (isolated world, read only) after it finished loading: true = nothing to see. HTML only (images, PDFs
 * and plain text are not judged); empty means no text, no media/frame/control elements anywhere in the body.
 */
export const BLANK_PAGE_SCRIPT = `(() => {
  const d = document;
  if (d.contentType && d.contentType !== 'text/html') return false;
  const b = d.body;
  if (!b) return true;
  // innerText is empty until layout. Read a layout property first so a page that already has text is not judged empty.
  void b.offsetHeight;
  if ((b.innerText || '').trim() !== '') return false;
  return b.querySelector('img,svg,canvas,video,audio,iframe,embed,object,picture,input,textarea,button,select,frameset') === null;
})()`;
