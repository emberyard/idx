import { AGENT_CHOICE_LABEL, CONTEXT_MAP, CONTEXT_RING } from '#config';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { Popover } from '../chat/ChatStatus';
import { chatCli } from '../chat/cliFeatures';
import { contextUpdating, latestContext } from '../chat/timeline';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { cn } from '../lib/cn';
import { contextTextTone, Meter, Select, Tooltip } from '../ui';
import { contextLevel } from '@idx/protocol/limit-view';
import { CacheWarmChip } from '../chat/CacheWarmChip';
import { formatTokens, joinSentences } from '../lib/format';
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
  if (compacting) out.push(CONTEXT_RING.compacting);
  else if (compact !== null) out.push(compact.pre !== undefined ? CONTEXT_RING.compacted(formatTokens(compact.pre), compact.post !== undefined ? formatTokens(compact.post) : null) : CONTEXT_RING.compactedOnce);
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
          'inline-flex h-control-sm min-w-control shrink-0 items-center justify-center gap-1 rounded-md px-1 hover:bg-overlay-hover aria-expanded:bg-overlay-selected focus:outline-none focus-visible:ring-1 focus-visible:ring-field-border',
          full || near ? contextTextTone(step.level) : 'text-muted-foreground hover:text-foreground',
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
        {/* ticket 2057: a plain ring until the chat is nearly full; then it says how full, always with "used" (the plan says "left"). */}
        {text !== undefined ? <span data-context-pct={known || undefined} data-short={short || undefined} className={cn('type-meta tabular-nums whitespace-nowrap', !known && 'text-subtle-foreground')}>{text}</span>
          : near || full ? <span data-context-pct className="type-meta tabular-nums whitespace-nowrap">{CONTEXT_RING.used(Math.round(pct))}</span> : null}
      </button>
      </Tooltip>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={title} side="top" align="start" className="w-80" fromAnchor>
        <div data-testid="context-ring-panel" className="flex max-w-full flex-col gap-2 px-2 pb-1">
          <p data-context-title className="pt-1.5 sidebar-head text-subtle-foreground">{known ? CONTEXT_RING.heading(Math.round(pct)) + (level ? ` · ${level}` : '') : title}</p>
          {known ? <Meter label={CONTEXT_RING.bar} value={Math.round(pct)} tone={full ? 'reached' : near ? 'near' : 'ok'} /> : updating ? (
            <p data-testid="context-ring-updating" className="type-meta text-muted-foreground">{CONTEXT_RING.updatingNote}</p>
          ) : (
            <p data-testid="context-ring-unknown" className="type-meta text-muted-foreground">
              {never && cli ? CONTEXT_MAP.cli[cli].note : CONTEXT_RING.waiting(cli ? AGENT_CHOICE_LABEL[cli] : AGENT_CHOICE_LABEL.claude)}
            </p>
          )}
          {known ? <p data-context-line className="type-meta text-subtle-foreground">{[CONTEXT_RING.amounts(used, max), ctx.compactAt ? CONTEXT_RING.summarisedNear(Math.round((ctx.compactAt / ctx.maxTokens) * 100)) : null].filter(Boolean).join(' ')}</p> : null}
          {cli === 'claude' && given ? <SummarisePoint sessionId={given} compactAt={ctx?.compactAt} block={ctx?.compactBlock} /> : null}
          {/* Owner 21 Nov: how long a resend stays fast is a context fact, so it lives here, not beside the attach button. */}
          <div data-ring-cache className="empty:hidden"><CacheWarmChip sessionId={sessionId} /></div>
          {facts.length > 0 ? (
            <ul aria-label={CONTEXT_RING.known} data-testid="context-ring-facts" className="flex flex-col gap-0.5 type-meta text-muted-foreground">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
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
  const at = compactAt === undefined ? S.atUnknown : S.at(formatTokens(compactAt));
  return (
    // One row: the words and the choice. What it costs, when it applies and what the agent last reported are on its hover.
    <Tooltip describe={false} className="w-full" label={joinSentences(block !== undefined ? [S[block]] : [S.cost, waits ? S.waits[waits] : S.when, at])}>
      <section data-ring-summarise className="flex w-full min-w-0 items-center gap-2 border-t border-border pt-2">
        <p className="min-w-0 flex-1 type-meta text-muted-foreground">{S.label}</p>
        <Select
          size="sm" label={S.label} testId="context-ring-summarise" emptyText={S.agentDefault} options={options} disabled={block !== undefined}
          value={chosen === undefined ? 'default' : step?.id ?? 'other'}
          onValueChange={(id) => { if (id !== 'other') void actions.setSummarisePoint(sessionId, S.steps.find((x) => x.id === id)?.tokens ?? null); }}
        />
        {block !== undefined ? <span data-testid="context-ring-summarise-block" className="sr-only">{S[block]}</span> : (
          <span className="sr-only">
            <span>{S.cost} {waits ? '' : S.when}</span>
            {waits ? <span data-testid="context-ring-summarise-waits">{S.waits[waits]}</span> : null}
            <span data-testid="context-ring-summarise-at">{at}</span>
          </span>
        )}
      </section>
    </Tooltip>
  );
}
