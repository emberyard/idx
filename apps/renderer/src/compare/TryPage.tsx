import { WAITING_FOR_ROOM } from '@idx/protocol/config-orchestration';
import { AGENT_CHOICE_LABEL } from '#config';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { BRAND_ICON_IDS, type BrandIconId } from '@idx/protocol/brand-icons';
import { STATUS_RULE } from '@idx/tokens';
import { ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CompareLane, CompareRun, Message, Permission, Session } from '../host/rpc';
import { useFollowLatest } from '../chat/JumpToLatest';
import { ReplyBody } from '../chat/LongReplyFoldView';
import { PromptBubble } from '../chat/PromptBubble';
import { PermissionCard } from '../chat/PermissionCard';
import { formatDuration, formatUsd } from '../lib/format';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';
import { BrandIcon } from '../ui/BrandIcon';
import { Button, DropdownMenu, IconButton, StatusGlyph, Tabs, Truncate } from '../ui';
import { laneItems, shownAsk } from './laneAsk';
import { laneNumbers } from './laneNames';
import { forgetTry, noteLaneIds, tryById } from './tryHide';
import { MoreIcon } from '../ui/icons';

const C = TRY_N_WAYS.copy;
/** Columns sit side by side at this width and above. Narrower, they become tabs. Measured on the page, not the window. */
const COLUMNS_MIN_PX = 900;

const BRANDS = new Set<string>(BRAND_ICON_IDS);

function laneName(lane: CompareLane): string {
  if (lane.label) return lane.label;
  const table = AGENT_CHOICE_LABEL as Readonly<Record<string, string>>;
  return table[lane.kind] ?? lane.kind;
}

/** Lane number by lane, from the rule the sidebar uses for the same runs (compare/laneNames). */
function laneNumbersOf(lanes: readonly CompareLane[]): Map<number, number> {
  const numbers = laneNumbers(lanes.map(laneName));
  const out = new Map<number, number>();
  lanes.forEach((lane, i) => { const n = numbers[i]; if (n) out.set(lane.n, n); });
  return out;
}

function isBrand(id: string): id is BrandIconId {
  return BRANDS.has(id);
}

/** Known time and cost only. A missing figure is left out. Both missing: no line. */
function metaLine(ms: number | null | undefined, costUsd: number | null | undefined): string | null {
  const parts: string[] = [];
  if (ms != null && ms > 0) parts.push(formatDuration(ms));
  if (costUsd != null && costUsd > 0) parts.push(formatUsd(costUsd));
  return parts.length > 0 ? parts.join(' · ') : null;
}

function columnState(lane: CompareLane, session: Session | undefined, pending: readonly Permission[], kept: boolean): { word: string; ink: string; working: boolean } {
  if (kept) return { word: C.kept, ink: STATUS_RULE.stopped.inkClass, working: false };
  if (lane.halted) return { word: STATUS_RULE.stopped.label, ink: STATUS_RULE.stopped.inkClass, working: false };
  if (lane.queued) return { word: lane.waitingRoom ? WAITING_FOR_ROOM : C.queued, ink: STATUS_RULE.stopped.inkClass, working: false };
  const status = session?.status ?? lane.status;
  const asking = pending.length > 0 || status === 'needs_you';
  if (asking) return { word: STATUS_RULE.waiting.label, ink: STATUS_RULE.waiting.inkClass, working: false };
  if (status === 'error') return { word: STATUS_RULE.failed.label, ink: STATUS_RULE.failed.inkClass, working: false };
  if (status === 'done' || lane.state === 'discarded' || lane.state === 'archived') {
    if (lane.state === 'discarded' || lane.state === 'archived') return { word: STATUS_RULE.stopped.label, ink: STATUS_RULE.stopped.inkClass, working: false };
    return { word: STATUS_RULE.done.label, ink: STATUS_RULE.done.inkClass, working: false };
  }
  return { word: STATUS_RULE.running.label, ink: STATUS_RULE.running.inkClass, working: true };
}

function LaneIcon({ kind }: { kind: string }) {
  if (kind === 'acp') {
    return <span aria-hidden className="inline-flex size-4 shrink-0 items-center justify-center type-caption text-muted-foreground">Aa</span>;
  }
  if (!isBrand(kind)) return null;
  return <BrandIcon id={kind} size="icon-sm" />;
}

function LaneColumn({ run, lane, number, session, messages, pending, busy, onKeep, onStop, onOpen }: {
  run: CompareRun; lane: CompareLane; number: number | undefined; session: Session | undefined; messages: readonly Message[]; pending: readonly Permission[];
  busy: boolean; onKeep(): void; onStop(): void; onOpen(): void;
}) {
  const kept = run.keptLane === lane.n;
  const state = columnState(lane, session, pending, kept);
  const items = laneItems(messages, run.task, lane.sessionId, lane.answer);
  const answered = items.some((item) => item.kind === 'answer');
  const meta = metaLine(lane.ms, lane.costUsd);
  const name = laneName(lane);
  const done = state.word === STATUS_RULE.done.label;
  // Each lane scrolls on its own. It opens at its newest line and follows new output until the person scrolls up (the chat's own rule).
  const scroller = useRef<HTMLDivElement>(null);
  useFollowLatest(scroller, [messages, pending], lane.sessionId, state.working);
  return (
    <section data-try-lane={lane.n} aria-label={number ? `${name} ${number}` : name} className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border first:border-l-0">
      <header data-lane-header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2">
        <LaneIcon kind={lane.kind} />
        <span data-lane-name className="max-w-full flex-[1_0_auto] truncate text-sm font-medium text-foreground">{name}{number ? <span data-lane-number className="font-normal text-muted-foreground"> · {number}</span> : null}</span>
        <span data-lane-status className={cn('shrink-0 text-xs', state.ink)}>{state.word}</span>
        <div data-lane-actions className="ml-auto flex shrink-0 items-center gap-1">
          {state.working ? <Button size="sm" variant="quiet" disabled={busy} onClick={onStop}>{C.stopLane}</Button> : null}
          <Button size="sm" variant="quiet" onClick={onOpen}>{C.open_chat}</Button>
          {run.keptLane === null && lane.state === 'active' ? <Button size="sm" variant={done ? 'primary' : 'quiet'} disabled={busy} onClick={onKeep}>{C.keep}</Button> : null}
        </div>
      </header>
      {meta ? <p data-lane-meta className="shrink-0 px-3 pt-2 text-xs text-muted-foreground">{meta}</p> : null}
      <div ref={scroller} data-lane-scroll className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-3 pb-4 pt-3">
        <div className="mx-auto flex w-full min-w-0 max-w-chat-fluid flex-col gap-transcript break-words">
          {items.map((item) => item.kind === 'ask'
            ? <PromptBubble key={item.id} id={item.id} text={item.text} />
            : <div key={item.id} data-lane-answer className="min-w-0"><ReplyBody id={item.id} text={item.text} /></div>)}
          {pending.map((permission) => <PermissionCard key={permission.id} permission={permission} active={false} />)}
          {state.working && !answered && pending.length === 0 ? <StatusGlyph kind="working" label={STATUS_RULE.running.label} /> : null}
        </div>
      </div>
    </section>
  );
}

/** The try, in the chat column. One column per run. One message box for all of them. */
export function TryPage({ runId }: { runId: string }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const seed = tryById(runId);
  const [run, setRun] = useState<CompareRun | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<number | null>(null);
  const [tab, setTab] = useState('1');
  const [wide, setWide] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const saw = useRef(false);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const permissions = useIdx((s) => s.permissions);

  useEffect(() => {
    let live = true;
    const pull = (): void => {
      void client.call('compare.get', { id: runId }).then((next) => {
        if (!live || !next?.id) return;
        saw.current = true;
        setRun(next);
        if (next.broughtIn) setNote(next.broughtIn);
        noteLaneIds(next.id, next.lanes.map((lane) => lane.sessionId), next.keptLane);
        for (const lane of next.lanes) {
          if (!store.getState().messagesLoad[lane.sessionId]) void loadMessages(client, store, lane.sessionId);
        }
      }, () => { if (live && !saw.current) setNote('The runs could not be read.'); });
    };
    pull();
    const timer = setInterval(pull, TRY_N_WAYS.refreshMs);
    return () => { live = false; clearInterval(timer); };
  }, [client, runId, store]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0) return;
      setWide(width >= COLUMNS_MIN_PX);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const task = shownAsk(run?.task || seed?.task || '');
  const numbers = laneNumbersOf(run?.lanes ?? []);
  const tabName = (lane: CompareLane): string => { const n = numbers.get(lane.n); return n ? C.laneNumbered(laneName(lane), n) : laneName(lane); };
  const lanes = (run?.lanes ?? []).filter((lane) => (run?.keptLane != null ? lane.n === run.keptLane : lane.state === 'active' || lane.state === 'kept'));
  const tabValue = lanes.some((lane) => String(lane.n) === tab) ? tab : String(lanes[0]?.n ?? '1');
  const act = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try { await work(); } catch (e) { setNote((e as Error).message || 'That did not work.'); } finally { setBusy(false); }
  };

  const keep = (n: number, asUncommitted = false): void => {
    void act(async () => {
      const next = await client.call('compare.keep', { id: runId, n, ...(asUncommitted ? { asUncommitted: true } : {}) });
      setRun(next);
      setOffer(next.applyOffer?.n ?? null);
      const said = next.applyOffer?.message ?? next.broughtIn;
      if (said) setNote(said);
    });
  };

  const column = (lane: CompareLane) => (
    <LaneColumn
      key={lane.n}
      run={run!}
      lane={lane}
      number={numbers.get(lane.n)}
      session={sessions[lane.sessionId]}
      messages={messages[lane.sessionId] ?? []}
      pending={(permissions[lane.sessionId] ?? []).filter((permission) => permission.resolvedAs === undefined)}
      busy={busy}
      onKeep={() => keep(lane.n)}
      onStop={() => { void act(async () => { setRun(await client.call('compare.stop', { id: runId, n: lane.n })); }); }}
      onOpen={() => { void actions.openChat(run?.projectId ?? seed?.projectId ?? '', lane.sessionId); }}
    />
  );

  return (
    <div ref={box} data-try-page={runId} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-control shrink-0 items-center gap-2 border-b border-border px-3">
        <Truncate text={task} className="min-w-0 flex-1 text-sm text-foreground" />
        <DropdownMenu
          label="More"
          entries={[{ kind: 'item', id: 'remove', label: C.removeTry, onSelect: () => { void act(async () => { await client.call('compare.archive', { id: runId }); forgetTry(runId); }); } }]}
          trigger={(props) => <IconButton {...props} label="More" size="md" variant="quiet"><MoreIcon /></IconButton>}
        />
      </header>
      {wide ? (
        <div data-try-columns className="flex min-h-0 min-w-0 flex-1">{lanes.map(column)}</div>
      ) : (
        <div data-try-tabs className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Tabs
            label="Runs"
            variant="underline"
            value={tabValue}
            onValueChange={setTab}
            items={lanes.map((lane) => ({
              value: String(lane.n),
              label: tabName(lane),
              adornment: (sessions[lane.sessionId]?.status === 'needs_you' || lane.status === 'needs_you') ? <span aria-hidden className="size-1.5 rounded-full bg-attn" /> : undefined,
            }))}
          />
          {lanes.filter((lane) => String(lane.n) === tabValue).map(column)}
        </div>
      )}
      <form
        className="mx-auto w-full max-w-chat-fluid shrink-0 px-4 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          const noteText = text.trim();
          if (!noteText || busy) return;
          void act(async () => { setRun(await client.call('compare.note', { id: runId, text: noteText })); setText(''); });
        }}
      >
        {note ? <p data-try-note className="mb-2 text-sm text-muted-foreground">{note}</p> : null}
        {offer !== null && run?.keptLane === null ? <Button type="button" size="sm" variant="primary" className="mb-2" data-try-apply disabled={busy} onClick={() => keep(offer, true)}>{WORKTREE_TASK.bring.applyUnsaved}</Button> : null}
        <div className="composer-surface relative flex flex-col">
          <textarea
            aria-label={C.notePlaceholder}
            value={text}
            placeholder={C.notePlaceholder}
            rows={1}
            onChange={(e) => { setText(e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            className="field-sizing-content w-full resize-none bg-transparent px-4 text-read font-normal text-foreground outline-none pe-3.5 placeholder:font-normal placeholder:text-composer-placeholder"
          />
          <div className="flex items-center justify-end px-3.5 pb-2">
            <IconButton type="submit" label={C.noteSend} shape="round" size="md" variant={text.trim() ? 'primary' : 'secondary'} disabled={busy || text.trim() === ''} data-send>
              <ArrowUp />
            </IconButton>
          </div>
        </div>
      </form>
    </div>
  );
}
