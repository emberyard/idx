import { Fragment, type ReactNode, useMemo } from 'react';
import { WebLink } from '../chat/ChatLinks';
import { webUrl } from './classify';

/** ticket 294: web addresses inside plain text (tool output) become the same links as everywhere else. */
const URL_RE = /https?:\/\/[^\s<>"'`]+/g;
/** Punctuation that ends a sentence, not an address. */
const TRAIL = /[.,;:!?)\]}>]+$/;

export function splitLinks(text: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const url = m[0].replace(TRAIL, '');
    if (!webUrl(url)) continue;
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: url, url });
    at = start + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

export function Linkified({ text }: { text: string }): ReactNode {
  const parts = useMemo(() => splitLinks(text), [text]);
  return parts.map((p, i) => (p.url ? <WebLink key={i} url={p.url}>{p.text}</WebLink> : <Fragment key={i}>{p.text}</Fragment>));
}
