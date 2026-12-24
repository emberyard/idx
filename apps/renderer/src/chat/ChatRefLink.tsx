import { isValidElement, useEffect, useState, type ReactNode } from 'react';
import { CHAT_LINK, chatHref, chatIdFromHref } from '#config';
import type { HostClient, Session } from '../host/rpc';
import { useActionsOr, useClientOr, useIdxOr, useIdxStoreOr } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { cn } from '../lib/cn';
import { MasterChip } from '../master/MasterChip';
import { useInMasterChat } from '../master/MasterChatContext';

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

/** ticket 1884: one look at every chat (archived too) per window and lifetime, shared by every chip the window draws. */
const looks = new WeakMap<HostClient, { at: number; all: Promise<readonly Session[] | null> }>();
function everyChat(client: HostClient): Promise<readonly Session[] | null> {
  const hit = looks.get(client);
  if (hit && Date.now() - hit.at < CHAT_LINK.lookupCacheMs) return hit.all;
  const all = client.call('session.list', { includeArchived: true }).then((x) => x, () => null);
  looks.set(client, { at: Date.now(), all });
  return all;
}

/**
 * ticket 1884: the chats a text names, by id: the row from the window's store, else from the one shared look. `null` = not on this Mac;
 * no entry = not known (still looking, or the look failed), which is never shown as missing.
 */
export function useNamedChats(ids: readonly string[]): ReadonlyMap<string, Session | null> {
  const client = useClientOr();
  const store = useIdxStoreOr();
  const key = ids.join(' ');
  // Re-render when a named chat appears, goes, or changes its name or agent; not on its every update.
  useIdxOr((s) => ids.map((id) => { const x = s.sessions[id]; return x ? `${x.kind} ${x.profileId} ${x.model ?? ''} ${sessionLabel(x)}` : ''; }).join('\n'), '');
  const [looked, setLooked] = useState<ReadonlyMap<string, Session | null>>(new Map());
  useEffect(() => {
    const wanted = key === '' ? [] : key.split(' ');
    if (!client || wanted.every((id) => store?.getState().sessions[id])) return undefined;
    let live = true;
    void everyChat(client).then((all) => { if (live && all) setLooked(new Map(wanted.map((id) => [id, all.find((x) => x.id === id) ?? null]))); });
    return () => { live = false; };
  }, [client, store, key]);
  const out = new Map<string, Session | null>();
  for (const id of ids) {
    const row = (store?.getState().sessions[id] as Session | undefined) ?? looked.get(id);
    if (row !== undefined) out.set(id, row);
  }
  return out;
}

/** The chip's look: quiet, on the line's own baseline, one line, never wider than the text around it. */
const CHIP = 'inline-flex max-w-full items-baseline gap-1 rounded-md border border-border bg-card px-1.5 align-baseline no-underline transition-quick hover:bg-hover focus-ring';

/**
 * ticket 1497 / ticket 1884: a named chat, drawn as one chip (the agent's mark and the chat's name) in answers and in the person's own
 * words. Click (or Enter) opens that chat the way a ⌘K chat row does (`openChat(project, chat)`,
 * the one open rule; a chat with no project opens in its quick-chat project, as its Chats row does); ⌘-click or a middle click opens it in its
 * own window. The address never leaves the page: every activation is handled here (default prevented), the link cannot be dragged out,
 * and main refuses a non-http scheme on navigation and in openExternal anyway. A link never sends, runs or changes anything.
 */
export function ChatRefLink({ id, children, quiet = false }: {
  id: string;
  /** The link's own text, shown only while the chat's name is not known. */
  children: ReactNode;
  /** The person's own words: always the quiet chip, also in a master chat. */
  quiet?: boolean;
}) {
  const actions = useActionsOr();
  const client = useClientOr();
  const known = useIdxOr((s) => s.sessions[id] as Session | undefined, undefined);
  const href = chatHref(id);
  const inMaster = useInMasterChat() && !quiet; // ticket 1587: in a master chat a chat link is the chip with the chat's live state
  const row = useNamedChats([id]).get(id);
  const name = row ? sessionLabel(row) : null;
  const missing = row === null;
  // A link whose own text is just its address or id says nothing: it reads "Open chat" until the name is known.
  const said = textOf(children);
  const own = said === '' || said === id || chatIdFromHref(said) !== null ? null : said;
  if (!actions || !href) return <span data-chat-link-off>{name ?? own ?? CHAT_LINK.copy.fallbackText}</span>;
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
    <a href={href} data-chat-link={id} data-chat-chip data-chat-missing={missing || undefined} draggable={false}
      className={cn(CHIP, missing ? 'text-muted-foreground' : 'text-foreground-strong')}
      {...(name === null ? {} : { 'aria-label': name })}
      {...(missing ? { 'aria-description': CHAT_LINK.copy.missing } : {})}
      onClick={(e) => { e.preventDefault(); void open(e.metaKey); }}
      // A middle click is ⌘-click (its own window); any other extra button does nothing.
      onAuxClick={(e) => { e.preventDefault(); if (e.button === 1) void open(true); }}
      onDragStart={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); void open(true); } }}>
      {row ? <CliMark session={row} always surface="panel" className="self-center" /> : null}
      <Truncate text={name ?? own ?? CHAT_LINK.copy.fallbackText} {...(missing ? { full: CHAT_LINK.copy.missing } : {})} className="max-w-72">{name === null && own !== null ? children : undefined}</Truncate>
    </a>
  );
}

/** ticket 1884: a bare id in an answer: the chip only for a chat that is known here, else the text exactly as written. */
export function BareChatRef({ id, children }: { id: string; children: ReactNode }) {
  return useNamedChats([id]).get(id) ? <ChatRefLink id={id}>{children}</ChatRefLink> : <>{children}</>;
}

/** The plain words of a link's own text (it may hold `code` or bold). */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}
