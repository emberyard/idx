import { chatRefsIn, chatTextParts, CHAT_LINK } from '#config';
import { Fragment, type ReactNode } from 'react';
import { ChatRefLink, useNamedChats } from './ChatRefLink';
import { PlainWords } from './LinkedText';

/**
 * ticket 1884: the person's words when they may name a chat: each named chat is one chip, everything else is the same words with the same
 * web and file links. `upTo` is where a folded message is cut: a chat the cut would split is shown whole. Its own piece (lazy).
 */
export default function ChatWords({ text, upTo }: { text: string; upTo?: number | undefined }): ReactNode {
  const named = useNamedChats(chatRefsIn(text));
  const out: ReactNode[] = [];
  let at = 0;
  for (const p of chatTextParts(text, (id) => !!named.get(id))) {
    if (upTo !== undefined && at >= upTo) break;
    out.push(p.kind === 'chat'
      ? <ChatRefLink key={at} id={p.id} quiet>{p.label ?? CHAT_LINK.copy.fallbackText}</ChatRefLink>
      : <Fragment key={at}><PlainWords text={upTo === undefined ? p.raw : p.raw.slice(0, upTo - at)} /></Fragment>);
    at += p.raw.length;
  }
  return <>{out}{upTo !== undefined && upTo < text.length ? '\u2026' : null}</>;
}
