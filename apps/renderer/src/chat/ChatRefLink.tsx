import type { ReactNode } from 'react';
import { CHAT_LINK, chatHref } from '#config';
import type { Session } from '../host/rpc';
import { useActionsOr, useClientOr, useIdxOr } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast } from '../ui';
import { MESSAGE_LINK } from './ChatLinks';

/**
 * IDX-1497: an `idx://chat/<id>` link in an answer. Click (or Enter) opens that chat, the same as its sidebar row; ⌘-click opens it
 * in a new window. A chat this window does not hold (archived, or in no open project) is looked up once on click; a chat this Mac
 * does not have says so. A link never sends, runs or changes anything.
 */
export function ChatRefLink({ id, children }: { id: string; children: ReactNode }) {
  const actions = useActionsOr();
  const client = useClientOr();
  const known = useIdxOr((s) => s.sessions[id] as Session | undefined, undefined);
  const href = chatHref(id);
  if (!actions || !href) return <span data-chat-link-off>{children}</span>;
  const title = known ? sessionLabel(known) : null;
  const open = async (newWindow: boolean): Promise<void> => {
    let projectId = known?.projectId;
    if (!projectId && client) {
      const all = await client.call('session.list', { includeArchived: true }).catch(() => [] as Session[]);
      projectId = all.find((x) => x.id === id)?.projectId;
    }
    if (!projectId) { toast({ title: CHAT_LINK.copy.missing }); return; }
    // The same two ways as a ⌘K chat row: open (the one open rule), or ⌘ = its own window.
    if (newWindow) await actions.popOut({ kind: 'session', projectId, ref: { sessionId: id } });
    else await actions.openChat(projectId, id);
  };
  return (
    <a href={href} data-chat-link={id} className={MESSAGE_LINK} title={title ? CHAT_LINK.copy.openTip(title) : undefined}
      onClick={(e) => { e.preventDefault(); void open(e.metaKey); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); void open(true); } }}>
      {children}
    </a>
  );
}
