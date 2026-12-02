import type { ReactNode } from 'react';
import { CHAT_LINK, chatHref } from '#config';
import type { HostClient, Session } from '../host/rpc';
import { useActionsOr, useClientOr, useIdxOr } from '../store/context';
import { toast } from '../ui';
import { MasterChip } from '../master/MasterChip';
import { useInMasterChat } from '../master/MasterChatContext';
import { MESSAGE_LINK } from './ChatLinks';

/** Where a linked chat lives: its project (a chat with no project lives in its own quick-chat project), not on this Mac, or unknown (lookup failed). */
export type ChatLinkPlace = { kind: 'found'; projectId: string } | { kind: 'missing' } | { kind: 'failed' };

/** ticket 1497: the chat a link names, from the window's store first, else one `session.list` (archived chats and chats of closed projects included). */
export async function placeOfChat(id: string, known: Pick<Session, 'projectId'> | undefined, client: HostClient | null): Promise<ChatLinkPlace> {
  if (known) return { kind: 'found', projectId: known.projectId };
  if (!client) return { kind: 'failed' };
  let all: Session[];
  try { all = await client.call('session.list', { includeArchived: true }); } catch { return { kind: 'failed' }; }
  const hit = all.find((x) => x.id === id);
  return hit ? { kind: 'found', projectId: hit.projectId } : { kind: 'missing' };
}

/**
 * ticket 1497: an `idx://chat/<id>` link in an answer. Click (or Enter) opens that chat the way a ⌘K chat row does (`openChat(project, chat)`,
 * the one open rule; a chat with no project opens in its quick-chat project, as its Chats row does); ⌘-click or a middle click opens it in its
 * own window. The address never leaves the page: every activation is handled here (default prevented), the link cannot be dragged out,
 * and main refuses a non-http scheme on navigation and in openExternal anyway. A link never sends, runs or changes anything.
 */
export function ChatRefLink({ id, children }: { id: string; children: ReactNode }) {
  const actions = useActionsOr();
  const client = useClientOr();
  const known = useIdxOr((s) => s.sessions[id] as Session | undefined, undefined);
  const href = chatHref(id);
  const inMaster = useInMasterChat(); // ticket 1587: in a master chat a chat link is the chip with the chat's live state
  if (!actions || !href) return <span data-chat-link-off>{children}</span>;
  const open = async (newWindow: boolean): Promise<void> => {
    const place = await placeOfChat(id, known, client);
    if (place.kind === 'missing') { toast({ title: CHAT_LINK.copy.missing }); return; }
    if (place.kind === 'failed') { toast({ title: CHAT_LINK.copy.lookupFailed }); return; }
    // The same two ways as a ⌘K chat row: open (the one open rule), or ⌘ = its own window.
    if (newWindow) await actions.popOut({ kind: 'session', projectId: place.projectId, ref: { sessionId: id } });
    else await actions.openChat(place.projectId, id);
  };
  if (inMaster) {
    return (
      <MasterChip id={id} href={href} onOpen={(e) => { e.preventDefault(); void open(e.metaKey); }}
        onAuxOpen={(e) => { e.preventDefault(); if (e.button === 1) void open(true); }}
        onKeyOpen={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); void open(true); } }}>{children}</MasterChip>
    );
  }
  return (
    <a href={href} data-chat-link={id} className={MESSAGE_LINK} draggable={false}
      onClick={(e) => { e.preventDefault(); void open(e.metaKey); }}
      // A middle click is ⌘-click (its own window); any other extra button does nothing.
      onAuxClick={(e) => { e.preventDefault(); if (e.button === 1) void open(true); }}
      onDragStart={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); void open(true); } }}>
      {children}
    </a>
  );
}
