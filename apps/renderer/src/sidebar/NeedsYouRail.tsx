import { LIST_CAPS, NEEDS_YOU, RENDERER, SIDEBAR_NAV } from '#config';
import { useMemo } from 'react';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import type { WaitCause } from '../store/needsYou';
import { type GlyphKind, Row, useEnterMotion } from '../ui';
import { CliMark } from '../ui/CliMark';
import { Age, ChatMark } from './marks';
import { GroupHead } from './PinnedSection';
import { useSidebarFold } from './layout';
import { focusWaitingCardSoon } from '../app/regions';
import { riskTier, type RiskTier } from '../approval/riskWord';
import { byUrgency } from '../inbox/inboxModel';

const TIER_ORDER: readonly RiskTier[] = ['low', 'medium', 'high'];
/** The worst of a chat's waiting requests; no request with a verdict reads as Medium (a confirm, never claimed Low). */
const worstTier = (tiers: readonly RiskTier[]): RiskTier => tiers.reduce<RiskTier>((a, b) => (TIER_ORDER.indexOf(b) > TIER_ORDER.indexOf(a) ? b : a), tiers.length > 0 ? 'low' : 'medium');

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
  // ticket 1259: the same order as the Inbox (urgency, then age), from the one shared function.
  const all = useNeedsYouList();
  const items = useMemo(() => byUrgency(all), [all]);
  // Nothing waiting = nothing rendered. The group drops in (token motion) when the first item arrives, never at launch
  // or when Settings and back re-mounts it (ticket 61 gate).
  if (items.length === 0) return null;
  return <RailList items={items} />;
}

function RailList({ items }: { items: NeedsYouEntry[] }) {
  // ticket 1259: only while a chat is on screen; on a page the nav row is the selection.
  const activeId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const live = useIdx((s) => s.live);
  const liveKnown = useIdx((s) => s.liveKnown);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  // Past a dozen rows the group scrolls inside itself (never capped).
  const maxRows = LIST_CAPS.railExpandedRows * NEEDS_YOU.rowPx.two;
  const enter = useEnterMotion('rail-in');
  const fold = useSidebarFold('needsYou');
  // ticket 76: one open rule for every list (focus the window that has it, else here / a new window).
  const open = (a: NeedsYouEntry) => { void actions.openChat(a.projectId, a.sessionId); if (a.waiting.cause === 'permission') focusWaitingCardSoon(); }; // ticket 1183 (UX-11): 1 / 2 / 3 work at once
  return (
    <section aria-label={SIDEBAR_NAV.copy.needsYou} data-testid="needs-you-group" data-sidebar-section="needs-you" data-count={items.length}
      className={cn('sticky top-0 z-10 -mx-2 mb-2 flex flex-col gap-0 bg-sidebar px-2 pb-1', enter)}>
      {/* ticket 1259: Needs you reads first by its place, its amber dot and its count, not by a coloured box (the amber border and tint were the
          loudest thing in the app). Light and dark alike: the rows sit on the sidebar fill like every other group. */}
      <div data-needs-card className="flex flex-col">
      {/* IDX-1264: the group folds like every other (remembered); folded, its header still shows the amber dot and the count. */}
      <h2 className="contents">
        <GroupHead testId="needs-you" label={SIDEBAR_NAV.copy.needsYou} count={items.length} open={fold.open} onToggle={() => fold.set(!fold.open)}
          icon={<span aria-hidden data-needs-count={items.length} className="size-1.5 rounded-full bg-attn" />} />
      </h2>
      {fold.open ? <div className="flex min-h-0 flex-col gap-0 overflow-y-auto overscroll-contain" style={{ maxHeight: maxRows }}>
        {items.map((a) => {
          const title = sessionLabel(a.session);
          // ticket 591: a request's chat takes the shape of its most serious request; with no verdict it keeps the plain approval shape.
          const worst = a.waiting.cause === 'permission' ? worstRisk(a.waiting.requests) : null;
          const g = GLYPH[a.waiting.cause];
          // ticket 1183 (R2-24): one shape for one meaning: every approval is the filled triangle (the card says the risk).
          const raw = worst ? glyphOfRisk(worst) : g.kind;
          const kind: GlyphKind = raw.startsWith('approval') ? 'approval' : raw;
          // ticket 371: a request whose chat is not running is not live: it says so (hover text), and opening it offers Resume and send answer.
          // ticket 1259: the row carries the same risk stripe as its card in the chat and in the Inbox (worst request, as the card rates it).
          const stripe = a.waiting.cause === 'permission' ? worstTier((a.waiting.requests ?? []).map((p) => riskTier(p))) : a.waiting.cause === 'question' ? 'ask' : undefined;
          const stopped = isChatStopped({ live, liveKnown, sessions }, a.sessionId) ? stoppedRailLabel(a.waiting.cause) : null;
          const what = a.waiting.attention?.summary ?? NEEDS_YOU.cause[a.waiting.cause];
          const hover = [what, stopped, placeOf(projects[a.projectId])].filter(Boolean).join(' · ');
          return (
            <Row key={a.sessionId} variant="list" size="lg" selected={a.sessionId === activeId} accent onClick={() => open(a)} className="group"
              rootProps={{ 'data-needs-row': a.sessionId, 'data-needs-reason': a.reason, 'data-stripe': stripe, title: hover }}
              // ticket 1259: the second line says what is being asked, so the row is answerable from here.
              title={title} titleData={{ 'data-stopped': stopped ? '' : undefined }} description={stopped ?? what}
              leading={<ChatMark kind={kind} label={g.label} />}
              controlProps={{ 'data-roving': 'chat', 'aria-label': `${title}. ${hover}` }}
              // ticket 1183 (UX-19): no Dismiss button. A chat that waits keeps its row until it is answered (the x changed nothing: the chat still waited).
              // ticket 1259 (D): the title takes the row; the CLI and the age show on hover or focus (the second line already says what is asked).
              meta={<span data-row-trail className="hidden shrink-0 items-center justify-end gap-1.5 group-hover:flex group-focus-within:flex"><CliMark session={sessions[a.sessionId]} /><Age at={a.since} now={now} what="Waiting since" /></span>}
            />
          );
        })}
      </div> : null}
      </div>
    </section>
  );
}
