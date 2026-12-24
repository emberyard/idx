import { mayNameAChat } from '#config';
import { Fragment, lazy, Suspense, type ReactNode, useMemo } from 'react';
import { FileLink, WebLink } from './ChatLinks';
import { findLinksInText } from './linkDetect';

/** ticket 1884: the chips and their parser load only for a message that may name a chat. */
const ChatWords = lazy(() => import('./ChatWords'));

/**
 * ticket 1331: plain words (a message you sent) with the same links an answer has: a web address, and a path once main says a readable
 * file or folder is there. The words themselves are untouched: nothing is shortened, and what Copy takes is what was typed.
 * ticket 1884: a chat they name is one chip. `of` is the whole message when `text` is only its folded start.
 */
export function LinkedText({ text, of }: { text: string; of?: string }): ReactNode {
  if (!mayNameAChat(of ?? text)) return <PlainWords text={text} />;
  return (
    // Held unseen, not shown raw, for the moment the chips take to arrive.
    <Suspense fallback={<span className="invisible">{text}</span>}>
      <ChatWords text={of ?? text} upTo={of === undefined ? undefined : text.replace(/\u2026$/, '').length} />
    </Suspense>
  );
}

export function PlainWords({ text }: { text: string }): ReactNode {
  const hits = useMemo(() => findLinksInText(text, 'prose'), [text]);
  if (hits.length === 0) return text;
  const out: ReactNode[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.start > at) out.push(<Fragment key={`t${at}`}>{text.slice(at, h.start)}</Fragment>);
    const shown = text.slice(h.start, h.end);
    out.push(h.kind === 'web' ? <WebLink key={`l${h.start}`} url={h.value}>{shown}</WebLink> : <FileLink key={`l${h.start}`} path={h.value}>{shown}</FileLink>);
    at = h.end;
  }
  if (at < text.length) out.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return out;
}
