import { Fragment, useEffect, useState } from 'react';
import { CHAT_LINK } from '#config';
import type { ForkLinks } from '../host/rpc';
import { useClientOr } from '../store/context';
import { ChatRefLink } from './ChatRefLink';

/**
 * ticket 1497: one quiet line that ties a chat to the chat it continues (`where="top"`: "Continued from …") and to the chats that
 * continue it (`where="end"`: "Continued in …"). Read from the host's chat links (`context.forks`: a fork, a hand-off, a limit
 * hand-off), refreshed when a chat's record changes. Each name is a chat link. Nothing shows when there is no link.
 */
export function ContinuedLinks({ sessionId, where }: { sessionId: string | null; where: 'top' | 'end' }) {
  const client = useClientOr();
  const [links, setLinks] = useState<ForkLinks | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!client || !sessionId) { setLinks(null); return; }
    let live = true;
    client.call('context.forks', { chatId: sessionId }).then((r) => { if (live) setLinks(r); }, () => { if (live) setLinks(null); });
    return () => { live = false; };
  }, [client, sessionId, nonce]);
  useEffect(() => (client && sessionId ? client.on('context.changed', (p) => { if (p.sessionId === sessionId) setNonce((n) => n + 1); }) : undefined), [client, sessionId]);
  if (!links) return null;
  const C = CHAT_LINK.copy;
  if (where === 'top') {
    if (!links.parent) return null;
    return (
      <p data-continued="from" className="type-meta text-muted-foreground">
        {C.continuedFrom} <ChatRefLink id={links.parent.sessionId}>{links.parent.title || C.fallbackText}</ChatRefLink>
      </p>
    );
  }
  if (links.children.length === 0) return null;
  const shown = links.children.slice(0, CHAT_LINK.continuedMax);
  const more = links.children.length - shown.length;
  return (
    <p data-continued="in" className="type-meta text-muted-foreground">
      {C.continuedIn}{' '}
      {shown.map((c, i) => (
        <Fragment key={c.sessionId}>
          {i > 0 ? ', ' : null}
          <ChatRefLink id={c.sessionId}>{c.title || C.fallbackText}</ChatRefLink>
        </Fragment>
      ))}
      {more > 0 ? ` ${C.continuedMore(more)}` : null}
    </p>
  );
}
