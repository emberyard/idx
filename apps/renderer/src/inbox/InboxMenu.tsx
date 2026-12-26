import { HOME_PAGE } from '@idx/protocol/config-home';
import { ExternalLink, Copy, FileText } from 'lucide-react';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { buildChatActions, chatFacts, chatMenuEntries } from '../chat/chatActions';
import { tidyChatMenu } from '../chat/chatMenuModel';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { useChatActionOps } from '../chat/useChatActionOps';
import { copyText } from '../lib/clipboard';
import { resumeCommand } from '../lib/resumeCommand';
import { useActions, useIdxStore } from '../store/context';
import { DropdownMenu, type MenuEntry } from '../ui';
import { handoffText } from './handoff';
import { askText } from './inboxModel';
import { type OpenRowMenu, RowMenuContext } from './InboxRow';

const C = HOME_PAGE.copy;

/** ticket 2035: the one menu of every Inbox row (right-click; the rarer rows have a button too): open it, what only that row can do, then the chat's own actions. */
export function InboxMenu({ children }: { children: ReactNode }) {
  const actions = useActions();
  const store = useIdxStore();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const anchor = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState<{ sessionId: string; own: readonly MenuEntry[] } | null>(null);
  const open = useCallback<OpenRowMenu>((el, sessionId, own = []) => {
    if (!store.getState().sessions[sessionId]) return;
    anchor.current = el;
    setAt({ sessionId, own });
  }, [store]);
  const entries = (): MenuEntry[] => {
    if (!at) return [];
    const s = store.getState();
    const session = s.sessions[at.sessionId];
    const facts = session ? chatFacts(s, session.id, { inFront: false, resume: resumeCommand(session) }) : null;
    if (!session || !facts) return [];
    const acts = buildChatActions('sidebar', facts, makeOps(session.id, { rename: () => undefined }));
    // As in every chat menu: a row that cannot work now is left out, and none is red (Archive has its Undo).
    const own = (ids: Parameters<typeof chatMenuEntries>[1]): MenuEntry[] => tidyChatMenu(chatMenuEntries(acts, ids)).map((e) => (e.kind === 'item' && e.destructive ? { ...e, destructive: false } : e));
    const request = s.permissions[session.id]?.[0];
    return [
      { kind: 'item', id: 'open-chat', label: C.openChat, icon: ExternalLink, keys: 'enter', onSelect: () => void actions.openChat(session.projectId, session.id) },
      ...at.own,
      ...(request?.tool === 'Bash' ? [{ kind: 'item', id: 'copy-command', label: C.copyCommand, icon: Copy, onSelect: () => void copyText(askText(request), C.commandWord) } satisfies MenuEntry] : []),
      ...own(at.own.some((x) => x.id === 'job-dismiss') ? ['later', 'bringBack', 'markUnread'] : ['dismissError', 'later', 'bringBack', 'markUnread']),
      { kind: 'item', id: 'copy-handoff', label: C.copyHandoff, icon: FileText, keys: 'h', onSelect: () => void copyText(handoffText(session, s.projects[session.projectId]), C.summaryWord) },
      ...own(['archive']),
    ];
  };
  return (
    <RowMenuContext.Provider value={open}>
      {children}
      <DropdownMenu label={C.menu} align="end" openOn="first" descriptions="tooltip" entries={at ? entries() : []} anchorRef={anchor} open={at !== null} onOpenChange={(v) => { if (!v) setAt(null); }} />
      {handoff.dialog}
    </RowMenuContext.Provider>
  );
}
