import { LIST_CAPS, LISTS, RENDERER } from '#config';
import { X } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import type { AttentionItem } from '../host/rpc';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { orderAttention, sidebarChats } from '../store/selectors';
import { Badge, type GlyphKind, IconButton, StatusGlyph, Truncate, useEnterMotion } from '../ui';
import { cn } from '../lib/cn';
import { ListFilter, ShowAllButton, useCappedList } from '../ui/ListControls';
import { VirtualList } from '../ui/VirtualList';

/** The rail holds only what waits on you; finished sessions live in the sidebar's Idle / Settled groups. */
const GLYPH: Record<Exclude<AttentionItem['kind'], 'done'>, { kind: GlyphKind; label: string; fallback: string }> = {
  permission: { kind: 'approval', label: 'Permission request', fallback: 'Waiting for permission' },
  question: { kind: 'input', label: 'Question', fallback: 'Asked you a question' },
  error: { kind: 'error', label: 'Error', fallback: 'Stopped with an error' },
};

/** ticket 76: the expanded rail scrolls inside this many fixed-height rows. */
const RAIL_EXPANDED_MAX = LIST_CAPS.railExpandedRows * LISTS.rowPx.compact;

export function NeedsYouRail() {
  const attention = useIdx((s) => s.attention);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const activeProjectId = useIdx((s) => s.activeProjectId);
  const hidden = useIdx((s) => s.pendingArchive);
  // One place per chat, never the same title twice (ticket 59). The project in front already shows its own waiting chats
  // (its "Needs you" group), and every quick chat has a row in Chats below that shows "needs you" (Chats always lists
  // a waiting chat, even past "Show all"): the rail lists only folder chats waiting elsewhere.
  const listedChats = useMemo(
    () => new Set(sidebarChats({ projects, sessions, pendingArchive: hidden }).map((r) => r.project.id)),
    [projects, sessions, hidden],
  );
  const items = useMemo(
    () => orderAttention(attention).filter((a) => a.projectId !== activeProjectId && !listedChats.has(a.projectId)),
    [attention, activeProjectId, listedChats],
  );
  // Nothing waiting = nothing rendered. The rail drops in (token motion) when the first item arrives, never at launch
  // or when Settings ▸ back re-mounts it (ticket 61 gate).
  if (items.length === 0) return null;
  return <RailList items={items} />;
}

function RailList({ items }: { items: AttentionItem[] }) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const enter = useEnterMotion('rail-in');
  // ticket 76: one open rule for every list (focus the window that has it, else here / a new window).
  const open = (a: AttentionItem) => void actions.openChat(a.projectId, a.sessionId);
  const titleOf = useCallback((a: AttentionItem) => (a.kind === 'done' ? '' : a.summary ?? sessions[a.sessionId]?.title ?? GLYPH[a.kind].fallback), [sessions]);
  const text = useCallback((a: AttentionItem) => `${titleOf(a)} ${projects[a.projectId]?.name ?? ''}`, [titleOf, projects]);
  // ticket 76: hundreds waiting = the first few, "Show all N", and a filter; expanded, the rail scrolls in a fixed window.
  const list = useCappedList(items, { cap: LIST_CAPS.railRows, text });
  const row = (a: AttentionItem) => {
    if (a.kind === 'done') return null;
    const g = GLYPH[a.kind];
    const title = titleOf(a);
    return (
      // ticket 58: same geometry as a Chats row (padding, gap, age at the right edge); Dismiss overlays the age on hover.
      <div className="group relative flex h-row-slim items-center rounded-md transition-quick hover:bg-sidebar-row-hover">
        <button type="button" onClick={() => open(a)} className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 text-left">
          <StatusGlyph kind={g.kind} label={g.label} />
          <Truncate text={`${title} · ${projects[a.projectId]?.name ?? 'project'}`} className="flex-1 text-sm text-sidebar-foreground">
            {title}
            <span className="text-sidebar-muted-foreground"> · {projects[a.projectId]?.name ?? 'project'}</span>
          </Truncate>
          <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0">{formatAge(now - a.since)}</span>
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
    <section aria-label="Waiting on you" className={cn('mx-2 mt-2 flex flex-col gap-0.5 border-b border-sidebar-border pb-2', enter)}>
      <div className="flex h-control-sm items-center gap-2 px-2.5 text-xs font-medium text-sidebar-subtle-foreground">
        <span className="flex-1">Waiting on you</span>
        <Badge tone="warning">{items.length}</Badge>
      </div>
      {list.filterable && list.expanded ? <ListFilter label="Filter waiting chats" value={list.query} onChange={list.setQuery} className="mx-1" /> : null}
      {list.expanded ? (
        <div className="flex min-h-0 flex-col" style={{ maxHeight: RAIL_EXPANDED_MAX }}>
          <VirtualList label="Waiting chats" items={list.shown} rowPx={LISTS.rowPx.compact} virtualizeOver={LIST_CAPS.railExpandedRows}
            getKey={(a) => `${a.sessionId}-${a.kind}`} renderRow={row} />
        </div>
      ) : (
        list.shown.map((a) => <div key={`${a.sessionId}-${a.kind}`}>{row(a)}</div>)
      )}
      <ShowAllButton list={list} noun="waiting" />
    </section>
  );
}
