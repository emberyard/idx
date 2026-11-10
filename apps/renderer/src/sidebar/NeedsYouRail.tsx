import { LIST_CAPS, NEEDS_YOU, RENDERER, SIDEBAR_NAV } from '#config';
import { X } from 'lucide-react';
import { useMemo } from 'react';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import type { WaitCause } from '../store/needsYou';
import { type GlyphKind, IconButton, Truncate, useEnterMotion } from '../ui';
import { CliMark } from '../ui/CliMark';
import { Age, ChatMark, SectionLabel } from './marks';
import { ICON_SLOT, ROW_PAD, TRAIL } from './geometry';

/** The state mark of a waiting chat when it has no request with a verdict. The label is the plain cause. */
const GLYPH: Record<WaitCause, { kind: GlyphKind; label: string }> = {
  permission: { kind: 'approval', label: 'Permission request' },
  question: { kind: 'input', label: 'Question' },
  error: { kind: 'error', label: 'Error' },
};

/**
 * ticket 1163 NEEDS YOU group: pinned at the top of the sidebar's scroll area, above This project, only while a chat waits. It reads the ONE list
 * (`useNeedsYouList`, store/attention.ts), so its rows are exactly the chats the header count, the palette section, the Inbox, the project tabs,
 * the window title and the Dock badge count. Every waiting chat in every project and every no-project chat is a row, oldest first (never capped:
 * past a dozen rows the group scrolls inside itself). A row is the chat's state mark, its title and how long it has waited; a click opens the chat.
 */
export function NeedsYouRail() {
  const items = useNeedsYouList();
  // Nothing waiting = nothing rendered. The group drops in (token motion) when the first item arrives, never at launch
  // or when Settings and back re-mounts it (ticket 61 gate).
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
  // Past a dozen rows the group scrolls inside itself (never capped).
  const maxRows = LIST_CAPS.railExpandedRows * NEEDS_YOU.rowPx.one;
  const enter = useEnterMotion('rail-in');
  // ticket 76: one open rule for every list (focus the window that has it, else here / a new window).
  const open = (a: NeedsYouEntry) => void actions.openChat(a.projectId, a.sessionId);
  return (
    <section aria-label={SIDEBAR_NAV.copy.needsYou} data-testid="needs-you-group" data-sidebar-section="needs-you" data-count={items.length}
      className={cn('sticky top-0 z-10 -mx-2 mb-4 flex flex-col gap-px bg-sidebar px-2', enter)}>
      {/* ticket 1176 (SB6, SB7): no band and no rule; an empty 24 px chevron slot puts the label on the label column; the count is amber text in the age column (the title already says Needs you, so no chip). */}
      <div className={cn('flex h-control-sm items-center gap-2', ROW_PAD)}>
        <span aria-hidden className={ICON_SLOT} />
        <h2 className="flex flex-1 items-center gap-1.5 group-label"><SectionLabel label={SIDEBAR_NAV.copy.needsYou} /></h2>
        <span data-section-count aria-label={SIDEBAR_NAV.copy.needsYouRow(items.length)} className="pr-2 text-xs tabular-nums text-attn-text">{items.length}</span>
      </div>
      <div className="flex min-h-0 flex-col gap-px overflow-y-auto overscroll-contain" style={{ maxHeight: maxRows }}>
        {items.map((a) => {
          const title = sessionLabel(a.session);
          // ticket 591: a request's chat takes the shape of its most serious request; with no verdict it keeps the plain approval shape.
          const worst = a.waiting.cause === 'permission' ? worstRisk(a.waiting.requests) : null;
          const g = GLYPH[a.waiting.cause];
          const kind = worst ? glyphOfRisk(worst) : g.kind;
          // ticket 371: a request whose chat is not running is not live: it says so (hover text), and opening it offers Resume and send answer.
          const stopped = isChatStopped({ live, liveKnown, sessions }, a.sessionId) ? stoppedRailLabel(a.waiting.cause) : null;
          const what = a.waiting.attention?.summary ?? NEEDS_YOU.cause[a.waiting.cause];
          const hover = [what, stopped, placeOf(projects[a.projectId])].filter(Boolean).join(' · ');
          return (
            <div key={a.sessionId} data-needs-row={a.sessionId} data-needs-reason={a.reason} className="group relative">
              <div className="flex min-h-control-sm items-center rounded-md transition-quick group-hover:bg-sidebar-row-hover">
                <button type="button" onClick={() => open(a)} title={hover} aria-label={`${title}. ${hover}`}
                  className={cn('flex h-full min-h-control-sm min-w-0 flex-1 items-center gap-2 rounded-md py-1 pr-1 text-left', ROW_PAD)}>
                  <span className={ICON_SLOT}><ChatMark kind={kind} label={g.label} /></span>
                  <Truncate text={title} className="min-w-0 flex-1 text-sm text-sidebar-foreground" data-stopped={stopped ? '' : undefined} />
                  <CliMark session={sessions[a.sessionId]} />
                </button>
                {/* The age ends on the same edge as every other row's; the dismiss button overlays it on hover (opacity only). */}
                <span data-row-trail onClick={() => open(a)} className={cn(TRAIL, 'transition-quick group-hover:opacity-0 group-focus-within:opacity-0')}><Age at={a.since} now={now} what="Waiting since" /></span>
              </div>
              {/* Hover reveal is opacity-only (design language section 8); keyboard focus reveals it too. A chat with a request pending
                  is answered, not dismissed (dismissing would change nothing: the request still waits). */}
              {a.waiting.requests.length === 0 ? <IconButton
                label={`Dismiss ${title}`}
                size="xs"
                variant="ghost-muted"
                className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => void actions.dismissAttention(a.sessionId)}
              >
                <X />
              </IconButton> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
