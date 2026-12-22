import { useEffect, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { CHAT_LINK, CLI_MARK } from '#config';
import type { ForkLinks } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { cn } from '../lib/cn';
import { useActionsOr, useClientOr, useIdxStoreOr } from '../store/context';
import { Button, DropdownMenu, type MenuEntry, Tooltip, toast } from '../ui';
import { CliMark } from '../ui/CliMark';
import { placeOfChat } from './ChatRefLink';
import { useResync } from '../store/resync';

type Peer = ForkLinks['children'][number];

/**
 * ticket 1816: the chats this chat is linked to (the one it continues and the ones that continue it), read from the host's chat links
 * (`context.forks`: a fork, a hand-off, a limit hand-off) and refreshed when the chat's record changes. Null until read, and when there is none.
 */
export function useForkLinks(sessionId: string | null): ForkLinks | null {
  const client = useClientOr();
  const [links, setLinks] = useState<ForkLinks | null>(null);
  const [nonce, setNonce] = useState(0);
  const sync = useResync('linked-chats');
  useEffect(() => {
    if (!client || !sessionId) { setLinks(null); return; }
    let live = true;
    client.call('context.forks', { chatId: sessionId }).then((r) => { if (live) setLinks(r); }, () => { if (live) setLinks(null); });
    return () => { live = false; };
  }, [client, sessionId, nonce, sync]);
  useEffect(() => (client && sessionId ? client.on('context.changed', (p) => { if (p.sessionId === sessionId) setNonce((n) => n + 1); }) : undefined), [client, sessionId]);
  return links;
}

/**
 * ticket 1816: one quiet chip in the chat header: a link icon and "Linked N" (the chat it came from plus the chats continued from it). A click
 * opens a small menu: "Came from" (the parent) and "Continued in" (every child, newest first); a row opens that chat the way a chat link does
 * (ctrl-less click = open, the one open rule). No links: no chip. The chip never takes focus on its own; the menu is opened by the person.
 */
export function LinkedChatsChip({ sessionId, compact = false, className }: { sessionId: string | null; compact?: boolean; className?: string }) {
  const links = useForkLinks(sessionId);
  const actions = useActionsOr();
  const client = useClientOr();
  const store = useIdxStoreOr();
  const [open, setOpen] = useState(false);
  const total = (links?.parent ? 1 : 0) + (links?.children.length ?? 0);
  const C = CHAT_LINK.copy;
  const entries = useMemo<MenuEntry[]>(() => {
    if (!links || !open) return [];
    const openPeer = async (id: string): Promise<void> => {
      if (!actions) return;
      const place = await placeOfChat(id, store?.getState().sessions[id], client);
      if (place.kind === 'missing') { toast({ title: C.missing }); return; }
      if (place.kind === 'failed') { toast({ title: C.lookupFailed }); return; }
      await actions.openChat(place.projectId, id);
    };
    const row = (p: Peer): MenuEntry => ({
      kind: 'item', id: `linked-${p.sessionId}`, label: p.title || C.fallbackText, oneLine: true,
      description: C.rowMeta(CLI_MARK.names[p.kind as keyof typeof CLI_MARK.names] ?? p.kind, relativeAge(Math.max(0, Date.now() - p.at))),
      glyph: <CliMark session={{ kind: p.kind as never, profileId: store?.getState().sessions[p.sessionId]?.profileId ?? '' }} always bare surface="panel" />,
      onSelect: () => { void openPeer(p.sessionId); },
    });
    return [
      ...(links.parent ? [{ kind: 'label', id: 'linked-from', label: C.cameFrom } satisfies MenuEntry, row(links.parent)] : []),
      ...(links.children.length > 0 ? [{ kind: 'label', id: 'linked-in', label: C.continuedInHeading } satisfies MenuEntry, ...links.children.map(row)] : []),
    ];
  }, [links, open, actions, client, store, C]);
  if (total === 0) return null;
  const hover = C.chipTooltip(total);
  return (
    <DropdownMenu label={C.menuLabel} align="end" open={open} onOpenChange={setOpen} entries={entries}
      trigger={(p) => (
        <Tooltip label={hover}>
          <Button {...p} variant="quiet" size="sm" data-testid="linked-chip" data-compact={compact ? '' : undefined} aria-label={`${C.chip(total)}. ${hover}`}
            className={cn('shrink-0 tabular-nums text-muted-foreground', className)}>
            <Link2 aria-hidden />
            <span data-linked-count>{compact ? total : C.chip(total)}</span>
          </Button>
        </Tooltip>
      )} />
  );
}
