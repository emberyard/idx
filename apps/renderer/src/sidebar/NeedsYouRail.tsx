import { LIST_CAPS, LISTS, NEEDS_YOU, RENDERER, SIDEBAR_NAV } from '#config';
import { X } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import type { AttentionItem } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { orderAttention, placeOf } from '../store/selectors';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { Badge, type GlyphKind, IconButton, StatusGlyph, Truncate, useEnterMotion } from '../ui';
import { cn } from '../lib/cn';
import { ListFilter, ShowAllButton, useCappedList } from '../ui/ListControls';
import { VirtualList } from '../ui/VirtualList';
import { CliMark } from '../ui/CliMark';
import { Age, SectionLabel } from './marks';

/** The rail holds only what waits on you; finished sessions live in the sidebar's Idle / Settled groups. */
const GLYPH: Record<Exclude<AttentionItem['kind'], 'done'>, { kind: GlyphKind; label: string; fallback: string }> = {
  permission: { kind: 'approval', label: 'Permission request', fallback: 'Waiting for permission' },
  question: { kind: 'input', label: 'Question', fallback: 'Asked you a question' },
  error: { kind: 'error', label: 'Error', fallback: 'Stopped with an error' },
};

/** ticket 76: the expanded rail scrolls inside this many fixed-height rows. */
const RAIL_EXPANDED_MAX = LIST_CAPS.railExpandedRows * LISTS.rowPx.compact;

/**
 * ticket 295 NEEDS YOU: every chat waiting on you (approval, question, error) in every project and every quick chat, oldest first,
 * each row opens that chat. Only there when something waits. (The chat also keeps its own dot in its project's list.)
 */
export function NeedsYouRail() {
  const attention = useIdx((s) => s.attention);
  const items = useMemo(() => orderAttention(attention), [attention]);
  // Nothing waiting = nothing rendered. The rail drops in (token motion) when the first item arrives, never at launch
  // or when Settings ▸ back re-mounts it (ticket 61 gate).
  if (items.length === 0) return null;
  return <RailList items={items} />;
}

function RailList({ items }: { items: AttentionItem[] }) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const live = useIdx((s) => s.live);
  const liveKnown = useIdx((s) => s.liveKnown);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const enter = useEnterMotion('rail-in');
  // ticket 76: one open rule for every list (focus the window that has it, else here / a new window).
  const open = (a: AttentionItem) => void actions.openChat(a.projectId, a.sessionId);
  const titleOf = useCallback((a: AttentionItem) => (a.kind === 'done' ? '' : a.summary ?? sessions[a.sessionId]?.title ?? GLYPH[a.kind].fallback), [sessions]);
  const text = useCallback((a: AttentionItem) => `${titleOf(a)} ${placeOf(projects[a.projectId])}`, [titleOf, projects]);
  // ticket 76: hundreds waiting = the first few, "Show all N", and a filter; expanded, the rail scrolls in a fixed window.
  const list = useCappedList(items, { cap: LIST_CAPS.railRows, text });
  const row = (a: AttentionItem) => {
    if (a.kind === 'done') return null;
    const g = GLYPH[a.kind];
    const title = titleOf(a);
    // ticket 371: a request whose chat is not running is not live: it says so, and opening it offers Resume and send answer.
    const stopped = isChatStopped({ live, liveKnown, sessions }, a.sessionId) ? stoppedRailLabel(a.kind) : null;
    return (
      // ticket 58: same geometry as a Chats row (padding, gap, age at the right edge); Dismiss overlays the age on hover.
      <div className="group relative flex h-row-slim items-center rounded-md transition-quick hover:bg-sidebar-row-hover">
        <button type="button" onClick={() => open(a)} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 pr-2 text-left">
          <StatusGlyph kind={g.kind} label={g.label} />
          <Truncate text={`${title}${stopped ? ` · ${stopped}` : ''} · ${placeOf(projects[a.projectId])}`} className="flex-1 text-sm text-sidebar-foreground" data-stopped={stopped ? '' : undefined}>
            {title}
            {stopped ? <span className="text-warning-foreground"> · {stopped}</span> : null}
            <span className="text-sidebar-muted-foreground"> · {placeOf(projects[a.projectId])}</span>
          </Truncate>
          <CliMark session={sessions[a.sessionId]} className="border-sidebar-border text-sidebar-subtle-foreground" />
          <span className="shrink-0 text-xs text-sidebar-subtle-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0"><Age at={a.since} now={now} what="Waiting since" /></span>
        </button>
        {/* Hover reveal is opacity-only (design language §8); keyboard focus reveals it too. */}
        <IconButton
          label={`Dismiss ${sessions[a.sessionId]?.title ?? title}`}
          size="xs"
          variant="ghost-muted"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => void actions.dismissAttention(a.sessionId)}
        >
          <X />
        </IconButton>
      </div>
    );
  };
  return (
    <section aria-label={SIDEBAR_NAV.copy.needsYou} data-sidebar-section="needs-you" className={cn('mx-2 mt-2 flex flex-col gap-0.5 border-b border-sidebar-border pb-2', enter)}>
      {/* ticket 382: the header lines up with every other section's (chevron slot, then the label). */}
      <div className="flex h-control-sm items-center gap-1.5 pl-1.5 pr-2">
        <span aria-hidden className="size-icon shrink-0" />
        <h2 className="flex flex-1 items-center gap-1.5"><SectionLabel label={SIDEBAR_NAV.copy.needsYou} /></h2>
        <Badge tone="warning"><span aria-label={SIDEBAR_NAV.copy.needsYouRow(items.length)}>{items.length}</span></Badge>
      </div>
      {list.filterable && list.expanded ? <ListFilter label={NEEDS_YOU.filterChats} value={list.query} onChange={list.setQuery} className="mx-1" /> : null}
      {list.expanded ? (
        <div className="flex min-h-0 flex-col" style={{ maxHeight: RAIL_EXPANDED_MAX }}>
          <VirtualList label={NEEDS_YOU.chats} items={list.shown} rowPx={LISTS.rowPx.compact} virtualizeOver={LIST_CAPS.railExpandedRows}
            getKey={(a) => `${a.sessionId}-${a.kind}`} renderRow={row} />
        </div>
      ) : (
        list.shown.map((a) => <div key={`${a.sessionId}-${a.kind}`}>{row(a)}</div>)
      )}
      <ShowAllButton list={list} noun="waiting" />
    </section>
  );
}
