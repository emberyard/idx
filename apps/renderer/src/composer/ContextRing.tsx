import { ACCOUNTS, AGENT_ACTIVITY, AGENT_CHOICE_LABEL, ACCOUNT_REFUSED, CONTEXT_MAP, CONTEXT_RING, LIMITS_TABLE, USAGE_STRIP } from '#config';
import { CircleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { Popover } from '../chat/ChatStatus';
import { sliceLabel } from '../chat/ContextMapView';
import { chatCli } from '../chat/cliFeatures';
import { contextUpdating, latestContext } from '../chat/timeline';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import type { ContextMap } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { LimitRow, Meter, Select, Tooltip, Truncate } from '../ui';
import { limitTextTone } from '../ui/Meter';
import { contextLevel, limitBar, limitHoverText, limitView } from '@idx/protocol/limit-view';
import { limitTimeLeft } from '@idx/protocol/limit-table';
import { capabilitiesOf } from '../accounts/capabilities';
import { accountRefusal, useAccountMeta } from '../accounts/meta';
import { latestUsage } from '../chat/usage';
import { useNow } from '../lib/useNow';
import { chatCli as accountOf } from '../store/profiles';
import { CacheWarmChip } from '../chat/CacheWarmChip';
import { formatTokens } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { useClient, useIdx, useActions } from '../store/context';
import { useResync } from '../store/resync';

/** ticket 1259: what the chat itself shows about its context, from its own messages: images sent, the last compaction. Nothing is estimated. */
export function contextFacts(messages: readonly Message[], compacting: boolean): string[] {
  let images = 0;
  let compact: { pre?: number | undefined; post?: number | undefined } | null = null;
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'image' && m.role === 'user') images += 1;
      // ticket 1886: after a clear there is nothing left to have compacted, and no earlier picture is held.
      if (p.type === 'notice' && p.cleared) { compact = null; images = 0; }
      if (p.type === 'notice' && p.kind === 'compact') compact = { pre: p.preTokens, post: p.postTokens };
    }
  }
  const out: string[] = [];
  if (images > 0) out.push(CONTEXT_RING.images(images));
  out.push(compacting ? CONTEXT_RING.compacting
    : compact === null ? CONTEXT_RING.neverCompacted
    : compact.pre !== undefined ? CONTEXT_RING.compacted(formatTokens(compact.pre), compact.post !== undefined ? formatTokens(compact.post) : null)
    : CONTEXT_RING.compactedOnce);
  return out;
}

/**
 * Ticket 810: a small ring beside Attach. Calm until the window is near full, then amber.
 * Click opens used/limit and, only when the CLI sent categories, that breakdown.
 * ticket 1259 (owner issue 8): the ring is there for every chat. With no reading it is an empty ring, and the popover says plainly why
 * (this CLI never reports it, or no reply has come yet), then lists what the chat itself shows (images sent, compaction).
 */
export function ContextRing({ sessionId: given, text, short }: { sessionId: string | null; /** ticket 1707: the folder row's own words beside the ring ("34% context"); the toolbar ring shows the bare number. */ text?: string | undefined; /** The words are the short form (the hover keeps the whole). */ short?: boolean }) {
  // A new chat has no id yet: the ring is still there, empty.
  const sessionId = given ?? '';
  const ctx = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const updating = useIdx((s) => contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const compacting = useIdx((s) => s.activity[sessionId]?.kind === 'compacting');
  const cli = chatCli(kind, useIsAntigravityChat(sessionId));
  const [open, setOpen] = useState(false);
  // The message list is read only while the popover is open, so a streaming reply does not redraw the ring on every token.
  const messages = useIdx((s) => (open ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const anchor = useRef<HTMLButtonElement>(null);
  const facts = useMemo(() => (open ? contextFacts(messages, compacting) : []), [open, messages, compacting]);
  const never = cli ? CONTEXT_MAP.cli[cli].level === 'none' : false;
  const cliNeverReports = never;
  const known = ctx !== null && ctx.maxTokens > 0;
  const pct = known ? Math.min(100, Math.max(0, ctx.percentage)) : 0;
  const step = contextLevel(known ? pct : undefined);
  const near = step.level === 'near' || step.level === 'full';
  const full = step.level === 'full';
  const level = step.short ?? null;
  const used = known ? formatTokens(ctx.usedTokens) : '';
  const max = known ? formatTokens(ctx.maxTokens) : '';
  const tip = known ? CONTEXT_RING.tooltip(used, max) + (level ? ` · ${level}` : '') : updating ? CONTEXT_RING.updatingTip : cliNeverReports ? CONTEXT_RING.notReportedTip : CONTEXT_RING.emptyTip;
  const title = known ? CONTEXT_RING.title(used, max) + (level ? ` · ${level}` : '') : CONTEXT_RING.unknownTitle;
  return (
    <>
      <Tooltip label={tip}>
      <button
        ref={anchor}
        type="button"
        data-testid="context-ring"
        data-tone={known ? (full ? 'reached' : near ? 'near' : 'calm') : updating ? 'updating' : 'unknown'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={tip}
        onClick={() => setOpen(!open)}
        className={cn(
          'inline-flex h-control min-w-control shrink-0 items-center justify-center gap-1 rounded-full px-1.5 hover:bg-overlay-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-field-border',
          full ? 'text-danger' : near ? 'text-attn' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <svg viewBox="0 0 20 20" className="size-icon" aria-hidden>
          {/* ticket 1259 polish: the track is the ring's own ink, faded, so an empty ring stays legible on the white light-theme box (3:1). */}
          <circle data-context-track cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeOpacity={known ? CONTEXT_RING.trackOpacity.known : CONTEXT_RING.trackOpacity.empty} strokeWidth="2" />
          {known ? (
            <circle
              cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" pathLength={100}
              strokeDasharray={`${pct} 100`} strokeLinecap="round" transform="rotate(-90 10 10)"
            />
          ) : null}
        </svg>
        {/* ticket 1259: the ring is never a bare glyph: with a reading it carries its number; without one the popover says why. */}
        {text !== undefined ? <span data-context-pct={known || undefined} data-short={short || undefined} className={cn('type-meta tabular-nums whitespace-nowrap', !known && 'text-subtle-foreground')}>{text}</span>
          : known ? <span data-context-pct className="type-meta tabular-nums">{CONTEXT_RING.pct(Math.round(pct))}</span> : null}
      </button>
      </Tooltip>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={title} side="top" align="start">
        <div data-testid="context-ring-panel" className="flex flex-col gap-2 p-2">
          <p className="text-sm font-medium text-foreground">{title}</p>
          {known ? <Meter label={CONTEXT_RING.bar} value={Math.round(pct)} tone={full ? 'reached' : near ? 'near' : 'ok'} /> : updating ? (
            <p data-testid="context-ring-updating" className="text-sm text-muted-foreground">{CONTEXT_RING.updatingNote}</p>
          ) : (
            <p data-testid="context-ring-unknown" className="text-sm text-muted-foreground">
              {never && cli ? CONTEXT_MAP.cli[cli].note : CONTEXT_RING.waiting(cli ? AGENT_CHOICE_LABEL[cli] : AGENT_CHOICE_LABEL.claude)}
            </p>
          )}
          {known ? (cli ? <RingBreakdown sessionId={sessionId} cli={cli} open={open} /> : <p className="text-xs text-muted-foreground">{CONTEXT_MAP.summary(used, max, Math.round(pct))}</p>) : null}
          {cli === 'claude' && given ? <SummarisePoint sessionId={given} compactAt={ctx?.compactAt} block={ctx?.compactBlock} /> : null}
          <PlanLimits sessionId={given} />
          {/* Owner 21 Nov: how long a resend stays fast is a context fact, so it lives here, not beside the attach button. */}
          <div data-ring-cache className="empty:hidden"><CacheWarmChip sessionId={sessionId} /></div>
          {facts.length > 0 ? (
            <section aria-label={CONTEXT_RING.known} data-testid="context-ring-facts" className="flex flex-col gap-1 border-t border-border pt-2">
              <p className="text-xs font-medium text-muted-foreground">{CONTEXT_RING.known}</p>
              <ul className="flex flex-col gap-0.5">{facts.map((f) => <li key={f} className="text-sm text-foreground">{f}</li>)}</ul>
            </section>
          ) : null}
        </div>
      </Popover>
    </>
  );
}

/**
 * ticket 2009: a Claude chat's own summarise point. The agent's default unless the person picks a step; the line under it is what the
 * CLI itself last reported, so a model's smaller window or the person's own settings are never talked over.
 */
function SummarisePoint({ sessionId, compactAt, block }: { sessionId: string; compactAt: number | undefined; block: 'env' | 'off' | undefined }) {
  const chosen = useIdx((s) => s.sessions[sessionId]?.chatOptions?.autoCompactWindow);
  const handedOff = useIdx((s) => !!s.sessions[sessionId]?.handoff);
  const actions = useActions();
  const client = useClient();
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const phone = useIdx((s) => s.phone[sessionId]?.status);
  const sync = useResync('chat-options');
  const [waits, setWaits] = useState<'phone' | 'task' | 'scheduled'>();
  useEffect(() => {
    let on = true;
    client.call('session.chatOptionsInfo', { sessionId }).then((r) => { if (on) setWaits(r?.summariseWaits); }, () => undefined);
    return () => { on = false; };
  }, [client, sessionId, chosen, status, phone, sync]);
  const S = CONTEXT_RING.summarise;
  if (handedOff) return null;
  const step = S.steps.find((x) => x.tokens === chosen);
  const options = [
    { id: 'default', label: S.agentDefault },
    ...S.steps.map((x) => ({ id: x.id as string, label: x.label as string })),
    ...(chosen !== undefined && !step ? [{ id: 'other', label: S.other(chosen) }] : []),
  ];
  return (
    <section data-ring-summarise className="flex w-56 max-w-full flex-col gap-1 border-t border-border pt-2">
      <p className="text-xs font-medium text-muted-foreground">{S.label}</p>
      <Select
        size="sm" label={S.label} testId="context-ring-summarise" emptyText={S.agentDefault} options={options} disabled={block !== undefined}
        value={chosen === undefined ? 'default' : step?.id ?? 'other'}
        onValueChange={(id) => { if (id !== 'other') void actions.setSummarisePoint(sessionId, S.steps.find((x) => x.id === id)?.tokens ?? null); }}
      />
      {block !== undefined ? <p data-testid="context-ring-summarise-block" className="text-xs text-muted-foreground">{S[block]}</p> : (
        <>
          <p className="text-xs text-muted-foreground">{S.cost} {waits ? '' : S.when}</p>
          {waits ? <p data-testid="context-ring-summarise-waits" className="text-xs text-foreground">{S.waits[waits]}</p> : null}
          <p data-testid="context-ring-summarise-at" className="text-xs text-muted-foreground">{compactAt === undefined ? S.atUnknown : S.at(formatTokens(compactAt))}</p>
        </>
      )}
    </section>
  );
}

/** The plan limits of this chat's account, every window the agent reports (drawn only while the popover is open). Nothing reported: nothing. */
function PlanLimits({ sessionId }: { sessionId: string | null }) {
  const profiles = useIdx((s) => s.profiles);
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const model = useIdx((s) => (sessionId ? latestUsage(s.messages[sessionId] ?? EMPTY_MESSAGES)?.model ?? s.sessions[sessionId]?.model ?? null : null));
  const { profile } = accountOf(profiles, session, draftProfileId);
  const usage = useAccountMeta((s) => (profile ? s.usage[profile.id] : undefined));
  const now = useNow(usage ? USAGE_STRIP.tickMs : 0);
  if (!profile || capabilitiesOf(profile).usageStyle !== 'plan-windows') return null;
  const refused = accountRefusal(usage);
  if (refused !== undefined) return <p data-ring-limits className={cn('border-t border-border pt-2 text-sm', limitTextTone('reached'))}>{ACCOUNT_REFUSED.hover(profile.label, refused)}</p>;
  const windows = limitView(usage, now, { model }).windows.filter((w) => w.used !== undefined);
  if (windows.length === 0) return null;
  return (
    <section data-ring-limits aria-label={CONTEXT_RING.limits} className="flex w-56 max-w-full flex-col gap-2 border-t border-border pt-2">
      <p className="text-xs font-medium text-muted-foreground">{CONTEXT_RING.limits}</p>
      {windows.map((w) => {
        const left = limitTimeLeft(w.resetsAt, now);
        return <LimitRow key={w.id} className="type-caption font-normal" label={w.name} bar={limitBar({ percent: w.used!, reached: w.reached })} hover={limitHoverText(w, now)}
          name={<span className="text-muted-foreground">{w.name}</span>} meta={[left ? LIMITS_TABLE.copy.resetsIn(left) : null, w.age ?? null].filter(Boolean).join(' · ') || undefined} />;
      })}
    </section>
  );
}

function RingBreakdown({ sessionId, cli, open }: { sessionId: string; cli: keyof typeof CONTEXT_MAP.cli; open: boolean }) {
  const client = useClient();
  const [map, setMap] = useState<ContextMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asks = CONTEXT_MAP.cli[cli].level === 'breakdown';
  useEffect(() => {
    if (!open || !asks) return;
    let live = true;
    setMap(null);
    setError(null);
    client.call('session.contextMap', { sessionId }).then(
      (r) => { if (live) setMap(r); },
      (e) => { if (live) setError(`${CONTEXT_MAP.failed} ${errorMessage(e)}`.trim()); },
    );
    return () => { live = false; };
  }, [asks, client, sessionId, open]);
  if (!open) return null;
  if (!asks) return <p data-testid="context-ring-total" className="text-xs text-muted-foreground">{CONTEXT_MAP.cli[cli].note}</p>;
  if (error) return <p role="alert" className="text-xs text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p>;
  if (!map) return <p role="status" className="text-xs text-muted-foreground">{CONTEXT_MAP.loading}</p>;
  const rows = contextRingRows(map);
  if (rows.length === 0) {
    return <p data-testid="context-ring-total" className="text-xs text-muted-foreground">{CONTEXT_MAP.cli[cli].note}</p>;
  }
  return (
    <ul aria-label={CONTEXT_MAP.barLabel} data-testid="context-ring-rows" className="flex flex-col gap-1">
      {rows.map((row) => (
        <li key={`${row.key}:${row.label}`} data-slice={row.key} className="flex items-baseline justify-between gap-3 text-xs">
          <Truncate text={row.label} className="text-foreground" />
          <span className="shrink-0 tabular-nums text-muted-foreground">{row.share}</span>
        </li>
      ))}
      {map.deferredTokens ? <li className="text-xs text-muted-foreground">{CONTEXT_MAP.deferred(formatTokens(map.deferredTokens))}</li> : null}
    </ul>
  );
}

/** Percent rows for a real breakdown. No rows when the CLI did not send categories. */
export function contextRingRows(map: ContextMap): { key: string; label: string; share: string }[] {
  if (map.level !== 'breakdown' || map.slices.length === 0) return [];
  const summed = map.slices.reduce((n, s) => n + s.tokens, 0);
  const total = map.maxTokens && map.maxTokens > 0 ? map.maxTokens : summed;
  return [...map.slices].sort((a, b) => b.tokens - a.tokens).map((s) => ({
    key: s.key,
    label: sliceLabel(s),
    share: CONTEXT_MAP.share(s.tokens, total),
  }));
}
