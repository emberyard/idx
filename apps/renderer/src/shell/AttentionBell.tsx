import { orderByProjectNewest } from '@idx/protocol/attention-inbox';
import { plainStop } from '../lib/plainError';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { APPROVALS, ATTENTION_BELL, NEEDS_YOU } from '#config';
import { commandTitle } from '@idx/protocol/command-title';
import { Bell, CircleAlert } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { focusWaitingCardSoon } from '../app/regions';
import { useAllowAllSafe } from '../approval/AllowAllSafeButton';
import { judgeContextOf, riskTier, type RiskTier } from '../approval/riskWord';
import { useAnswerFlow } from '../approval/useAnswerFlow';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { str } from '../chat/toolSteps';
import { type FeedItem, feedOf } from '../inbox/inboxFeed';
import { askText, needsKind, riskWord } from '../inbox/inboxModel';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { Button, IconButton, Popover, TextLink, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';

const C = ATTENTION_BELL;
const NO_FETCHED: ReadonlySet<string> = new Set<string>();

/** The one plain sentence of what is asked: the agent's own summary, else the request's title, else what the command does, else the cause in words. */
function sentenceOf(entry: NeedsYouEntry): string {
  const request = entry.waiting.requests[0];
  const own = entry.waiting.attention?.summary ?? request?.title ?? plainStop(entry.session.lastError);
  if (own.trim() !== '') return own.trim();
  const command = request?.tool === 'Bash' ? str(request.input, 'command') : null;
  if (request && command) return commandTitle(command, judgeContextOf(request));
  return NEEDS_YOU.cause[entry.waiting.cause] ?? C.fallback[entry.waiting.cause];
}

const TIER_CLASS: Record<RiskTier, string> = {
  low: 'bg-overlay-hover text-muted-foreground',
  medium: 'bg-attn-surface text-attn-text',
  high: 'bg-danger-surface text-danger-text',
};

/** The answer buttons of one request. They run the approval card's own flow (`useAnswerFlow`): Low = Allow with an Undo window, Medium = Allow, then Allow this?. */
function Answer({ entry, onOpen }: { entry: NeedsYouEntry; onOpen(): void }) {
  const request = entry.waiting.requests[0]!;
  const flow = useAnswerFlow(request);
  useNow(flow.state === 'undo' ? APPROVALS.secondMs : 0);
  const open = <Button size="sm" variant="secondary" data-testid="bell-open" onClick={onOpen}>{C.openChat}</Button>;
  if (flow.state === 'undo') {
    return (
      <div className="flex items-center justify-end gap-2" data-testid="bell-undo">
        <span className="type-meta text-muted-foreground tabular-nums">{C.allowing(flow.secondsLeft(Date.now()))}</span>
        <Button size="sm" variant="secondary" data-testid="bell-undo-button" onClick={flow.undo}>{C.undo}</Button>
      </div>
    );
  }
  if (flow.state === 'sent') {
    return <div className="flex items-center justify-end gap-2"><span className="type-meta text-muted-foreground" data-testid="bell-sent">{flow.decision === 'deny' ? C.sent.deny : C.sent.allow}</span>{open}</div>;
  }
  return (
    <div className="flex items-center justify-end gap-1.5">
      {open}
      <Button size="sm" variant="secondary" data-testid="bell-deny" onClick={() => flow.press('deny')}>{C.deny}</Button>
      <Button size="sm" variant="primary" data-testid="bell-allow" onClick={() => flow.press('allow')}>{flow.state === 'confirm' ? C.confirm : C.allow}</Button>
    </div>
  );
}

/** One waiting chat: its agent mark, title and risk word, the one sentence, the command, and the buttons. */
function Block({ entry, onJump }: { entry: NeedsYouEntry; onJump(): void }) {
  const stopped = useIdx((s) => isChatStopped(s, entry.sessionId));
  const kind = needsKind(entry.waiting, NO_FETCHED);
  const request = entry.waiting.requests[0];
  const isApproval = (kind === 'tool' || kind === 'edit') && request !== undefined;
  const tier = isApproval ? riskTier(request) : null;
  // A High request is only ever allowed by the hold inside the chat, and a stopped chat resumes there: both show Open chat only.
  const answerable = isApproval && !stopped && tier !== 'high';
  const sentence = sentenceOf(entry);
  return (
    <div data-bell-block={entry.sessionId} data-kind={kind} data-risk={tier ?? undefined} tabIndex={0}
      className="rounded-lg p-2.5 outline-none focus-visible:bg-overlay-hover [&+&]:border-t [&+&]:border-separator">
      <div className="flex min-w-0 items-center gap-2 type-caption text-muted-foreground">
        <CliMark session={entry.session} always surface="panel" />
        <TextLink tone="inherit" data-testid="bell-title" onClick={onJump} className="min-w-0 flex-1 truncate text-left font-medium text-foreground no-underline hover:underline">{sessionLabel(entry.session)}</TextLink>
        {tier ? <span data-testid="bell-risk" className={cn('inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 type-caption', TIER_CLASS[tier])}>{tier === 'high' ? <CircleAlert aria-hidden className="size-icon-status" /> : null}{riskWord(tier)}</span> : null}
      </div>
      <p className="mt-1 mb-2 type-meta text-foreground text-pretty line-clamp-2">{sentence}</p>
      {stopped && stoppedRailLabel(entry.waiting.cause) ? <p data-testid="bell-stopped" className="-mt-1 mb-2 type-meta text-muted-foreground">{stoppedRailLabel(entry.waiting.cause)}</p> : null}
      {isApproval ? <Tooltip bare label={askText(request)}><code data-testid="bell-command" className="mb-2 block truncate rounded-md bg-well px-2 py-1 font-mono type-code text-muted-foreground">{askText(request)}</code></Tooltip> : null}
      {answerable ? <Answer entry={entry} onOpen={onJump} /> : (
        <div className="flex justify-end"><Button size="sm" variant="secondary" data-testid="bell-open" onClick={onJump}>{C.openChat}</Button></div>
      )}
    </div>
  );
}

/**
 * The bell at the right end of the sidebar's top band. It shows a count only while a chat needs you. The popover lists waiting chats
 * newest within each project, then long runs, limits, and workers, and answers a request with the card's own steps. It reads the one Needs you list.
 */
/** `align="end"`: the bell sits at the right edge of a header (Settings), so its list opens leftward under it. */
export function AttentionBell({ align = 'start' }: { align?: 'start' | 'end' } = {}) {
  const actions = useActions();
  const client = useClient();
  const all = useNeedsYouList();
  const list = useMemo(() => orderByProjectNewest(all.map((e) => ({ ...e, id: e.sessionId, at: e.since }))), [all]);
  const allow = useAllowAllSafe();
  const limits = useIdx((s) => s.resumeAt);
  const [open, setOpen] = useState(false);
  const [extras, setExtras] = useState<FeedItem[]>([]);
  // The popover hangs below the sidebar's top band (its left edge), not below the bell: the list reads from the sidebar's edge.
  const bell = useRef<HTMLSpanElement | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const count = list.length;
  // Going to another page (Settings, Usage) from the footer closes the list.
  const view = useIdx((s) => s.view);
  useEffect(() => { setOpen(false); }, [view]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void Promise.all([
      client.call('orchestration.waiting', {}).catch(() => ({ rows: [] as never[] })),
      client.call('session.results', {}).catch(() => [] as never[]),
    ]).then(([waiting, results]) => {
      if (!alive) return;
      setExtras(feedOf({
        needs: list,
        results: Array.isArray(results) ? results : [],
        limits: Object.values(limits).filter((l) => l.state === 'waiting'),
        workers: waiting.rows ?? [],
      }).filter((r) => r.kind !== 'needs'));
    }).catch(() => { if (alive) setExtras([]); });
    return () => { alive = false; };
  }, [open, client, list, limits]);
  const jump = (e: NeedsYouEntry): void => {
    setOpen(false);
    void actions.openChat(e.projectId, e.sessionId);
    if (e.waiting.cause === 'permission') focusWaitingCardSoon();
  };
  const move = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'a' || e.key === 'A' || e.key === 'd' || e.key === 'D') {
      const host = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-bell-block]') : null;
      const which = e.key.toLowerCase() === 'a' ? 'bell-allow' : 'bell-deny';
      const btn = e.shiftKey || e.key === 'A' ? null : host?.querySelector<HTMLElement>(`[data-testid="${which}"]`);
      if (btn) { e.preventDefault(); btn.click(); return; }
      if (e.key.toLowerCase() === 'a') { e.preventDefault(); setOpen(false); allow.open(); }
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'j' && e.key !== 'k') return;
    const blocks = [...(body.current?.querySelectorAll<HTMLElement>('[data-bell-block]') ?? [])];
    if (blocks.length === 0) return;
    e.preventDefault();
    const at = blocks.findIndex((b) => b === document.activeElement || b.contains(document.activeElement));
    const down = e.key === 'ArrowDown' || e.key === 'j';
    const next = down ? Math.min(blocks.length - 1, at + 1) : Math.max(0, at <= 0 ? 0 : at - 1);
    blocks[next]?.focus();
  };
  return (
    <>
      <span ref={bell} className="relative inline-flex">
        <Tooltip label={C.label}>
          <IconButton label={C.label} size="md" variant="quiet" data-testid="attention-bell" data-count={count || undefined} aria-haspopup="dialog"
            aria-pressed={open} onClick={() => { anchor.current = bell.current?.closest<HTMLElement>('[data-testid="sidebar-top-strip"]') ?? bell.current; setOpen((v) => !v); }}>
            <Bell />
          </IconButton>
        </Tooltip>
        {count > 0 ? <span aria-hidden data-testid="attention-badge" className="pointer-events-none absolute top-0.5 right-0 grid h-badge-count min-w-badge-count place-items-center rounded-full bg-attn px-1 text-center type-caption text-on-attn tabular-nums">{count}</span> : null}
      </span>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} label={C.popover} side="bottom" align={align}
        className={cn('mt-1 w-bell-popover rounded-dialog border-popover-border p-1.5', align === 'start' ? 'ml-3' : null)}>
        <div ref={body} onKeyDown={move} data-testid="bell-popover">
          <div className="flex items-center justify-between px-2.5 pt-2 pb-1.5 type-caption text-sidebar-header-foreground">
            <span data-testid="bell-header">{count > 0 ? C.header(count) : ATTENTION_INBOX.copy.allClear}</span>
            {allow.count > 0 ? <Button size="sm" variant="quiet" data-testid="bell-allow-all" onClick={() => { setOpen(false); allow.open(); }}>{C.allowAll}</Button> : null}
          </div>
          {count === 0 && extras.length === 0 ? <p className="px-2.5 pb-2 type-meta text-muted-foreground">{ATTENTION_INBOX.copy.allClearMeaning}</p> : null}
          {list.map((e) => <Block key={e.sessionId} entry={e} onJump={() => jump(e)} />)}
          {extras.map((x) => (
            <div key={x.id} data-testid="bell-extra" data-kind={x.kind} className="border-t border-separator px-2.5 py-2">
              <p className="type-meta text-foreground">{x.title}</p>
              <Button size="sm" variant="secondary" className="mt-1" onClick={() => { setOpen(false); void actions.openChat(x.projectId, x.sessionId); }}>{ATTENTION_INBOX.copy.open}</Button>
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}
