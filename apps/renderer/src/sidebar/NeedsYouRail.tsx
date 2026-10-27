import { ATTENTION_STATE, LAYOUT, LIST_CAPS, NEEDS_YOU, RENDERER, SIDEBAR_NAV } from '#config';
import { X } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { formatAge } from '../lib/format';
import { needsYouList, type NeedsYouEntry } from '../store/attention';
import { useObserverStore } from '../store/observerStore';
import { ATTENTION_VISUAL } from '../ui/attentionVisual';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import type { WaitCause } from '../store/needsYou';
import { useWaitingChats } from '../store/useWaiting';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { Badge, type GlyphKind, IconButton, StatusGlyph, Truncate, useEnterMotion } from '../ui';
import { cn } from '../lib/cn';
import { ListFilter, ShowAllButton, useCappedList } from '../ui/ListControls';
import { VirtualList } from '../ui/VirtualList';
import { CliMark } from '../ui/CliMark';
import { Age, SectionLabel } from './marks';

/** The rail holds only what waits on you (ticket 410: the one selector's list, one row per chat); finished sessions live in the sidebar's chat lists. */
const GLYPH: Record<WaitCause, { kind: GlyphKind; label: string }> = {
  permission: { kind: 'approval', label: 'Permission request' },
  question: { kind: 'input', label: 'Question' },
  error: { kind: 'error', label: 'Error' },
};


/**
 * ticket 295 NEEDS YOU: every chat waiting on you (approval, question, error) in every project and every quick chat, oldest first,
 * each row opens that chat. Only there when something waits. (The chat also keeps its own dot in its project's list.)
 */
export function NeedsYouRail() {
  const waiting = useWaitingChats();
  // ticket 617 / ticket 630: the single Needs you list: waiting chats, then chats the Observer found Stuck or Failing (the Watch list folded in).
  const findings = useObserverStore((s) => s.list);
  const sessions = useIdx((s) => s.sessions);
  const items = useMemo(() => needsYouList(waiting, findings, sessions), [waiting, findings, sessions]);
  // Nothing waiting = nothing rendered. The rail drops in (token motion) when the first item arrives, never at launch
  // or when Settings ▸ back re-mounts it (ticket 61 gate).
  if (items.length === 0) return null;
  return <RailList items={items} />;
}

function RailList({ items }: { items: NeedsYouEntry[] }) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const live = useIdx((s) => s.live);
  const liveKnown = useIdx((s) => s.liveKnown);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const enter = useEnterMotion('rail-in');
  // ticket 426: a wide window gives each row a second line (project, Stopped), like a chat row; narrower, those words go to the hover text.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.wide.minWidth}px)`);
  const rowH = wide ? NEEDS_YOU.rowPx.two : NEEDS_YOU.rowPx.one;
  // ticket 76: one open rule for every list (focus the window that has it, else here / a new window).
  const open = (a: NeedsYouEntry) => void actions.openChat(a.projectId, a.sessionId);
  const titleOf = useCallback((a: NeedsYouEntry) => a.waiting ? a.waiting.attention?.summary ?? a.session.title ?? NEEDS_YOU.cause[a.waiting.cause] : sessionLabel(a.session), []);
  const text = useCallback((a: NeedsYouEntry) => `${titleOf(a)} ${placeOf(projects[a.projectId])}`, [titleOf, projects]);
  // ticket 76: hundreds waiting = the first few, "Show all N", and a filter; expanded, the rail scrolls in a fixed window.
  const list = useCappedList(items, { cap: LIST_CAPS.railRows, text });
  const row = (a: NeedsYouEntry) => {
    // ticket 617: the glyph comes from the one visual map; a Stuck / Failing line says the reason word and how long.
    const g = a.waiting ? GLYPH[a.waiting.cause] : { kind: ATTENTION_VISUAL.reason[a.reason].glyph, label: ATTENTION_STATE.reasons[a.reason].word };
    // ticket 591: a request's chat takes the shape of its most serious request (the label stays "Permission request"); no verdict = the plain approval shape.
    const worst = a.waiting?.cause === 'permission' ? worstRisk(a.waiting.requests) : null;
    const kind = worst ? glyphOfRisk(worst) : g.kind;
    const why = a.finding ? `${ATTENTION_STATE.reasons[a.reason].word} ${formatAge(Math.max(0, now - a.since))} · ` : '';
    const title = titleOf(a);
    // ticket 371: a request whose chat is not running is not live: it says so, and opening it offers Resume and send answer.
    const stopped = a.waiting && isChatStopped({ live, liveKnown, sessions }, a.sessionId) ? stoppedRailLabel(a.waiting.cause) : null;
    const place = placeOf(projects[a.projectId]);
    const meta = ` · ${why}${stopped ? `${stopped} · ` : ''}${place}`;
    const full = `${title}${meta}`;
    return (
      // ticket 58: same geometry as a Chats row (padding, gap, age at the right edge); Dismiss overlays the age on hover.
      <div data-needs-row={a.sessionId} data-needs-reason={a.reason} className="group relative flex items-center rounded-md transition-quick hover:bg-sidebar-row-hover" style={{ height: rowH }}>
        <button type="button" onClick={() => open(a)} title={wide ? undefined : full} className="flex h-full min-w-0 flex-1 flex-col justify-center gap-px rounded-md py-1 pl-2.5 pr-2 text-left">
          <span className="flex min-w-0 items-center gap-2">
            <StatusGlyph kind={kind} label={g.label} />
            <Truncate text={full} className="relative flex-1 text-sm text-sidebar-foreground" data-stopped={stopped ? '' : undefined}>
              {title}
              {wide ? null : <span className="sr-only">{meta}</span>}
            </Truncate>
            <CliMark session={sessions[a.sessionId]} className="border-sidebar-border text-sidebar-subtle-foreground" />
            <span className="shrink-0 text-xs text-sidebar-subtle-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0"><Age at={a.since} now={now} what="Waiting since" /></span>
          </span>
          {wide ? (
            <span data-preview className="flex min-w-0 pl-5">
              <Truncate text={meta.slice(3)} className="min-w-0 flex-1 text-xs text-sidebar-subtle-foreground">
                {why ? <span data-needs-reason={a.reason} className={ATTENTION_VISUAL.reason[a.reason].text}>{why}</span> : null}
                {stopped ? <span className="text-warning-foreground">{stopped} · </span> : null}
                {place}
              </Truncate>
            </span>
          ) : null}
        </button>
        {/* Hover reveal is opacity-only (design language §8); keyboard focus reveals it too. A chat with a request pending
            is answered, not dismissed (dismissing would change nothing: the request still waits). */}
        {a.waiting && a.waiting.requests.length === 0 ? <IconButton
          label={`Dismiss ${sessions[a.sessionId]?.title ?? title}`}
          size="xs"
          variant="ghost-muted"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => void actions.dismissAttention(a.sessionId)}
        >
          <X />
        </IconButton> : null}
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
        <div className="flex min-h-0 flex-col" style={{ maxHeight: LIST_CAPS.railExpandedRows * rowH }}>
          <VirtualList label={NEEDS_YOU.chats} items={list.shown} rowPx={rowH} virtualizeOver={LIST_CAPS.railExpandedRows}
            getKey={(a) => a.sessionId} renderRow={row} />
        </div>
      ) : (
        list.shown.map((a) => <div key={a.sessionId}>{row(a)}</div>)
      )}
      <ShowAllButton list={list} noun="waiting" />
    </section>
  );
}
