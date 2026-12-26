import { errorMessage } from '../lib/useAsync';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { plainMcpRecord } from '@idx/protocol/job-failure';
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { toolTitle } from '../chat/toolSteps';
import { toolSummary } from '../chat/tools';
import type { HostClient, Permission } from '../host/rpc';
import { clearAnswerDraft } from '../store/answerDrafts';
import { markAnsweredHere, unmarkAnsweredHere } from '../store/answeredHere';
import { useActionsOr, useClient, useIdx, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import type { IdxState, IdxStore } from '../store/store';
import { Button, Check, Dialog, Tooltip } from '../ui';
import { CARD_BUTTON } from '../ui/cardButton';
import { WORDS } from '#config';
import { CodeWell } from '../chat/CommandSteps';
import { tildePath } from '../chat/paths';
import { toast, useToasts } from '../ui/Toast';
import { isChatStopped } from '../chat/stoppedAsk';
import { PRESSED_ALLOW } from './pressedCopy';
import { cn } from '../lib/cn';
import { safeRequests } from './allowAllSafe';
import { RiskLabel } from './CardFrame';
import { KeyHint, PermissionBody } from './parts';
import { requestFolder, riskReason } from './riskWord';
import { type PendingEntry, usePending } from './pending';

/*
 * Lane D: Allow all safe. One button, one confirmation that lists every request and its count, one undo line, then one
 * `session.answerPermission` per request, in parallel, each by its own id and chat.
 *
 * Safety rules kept here (the rule for "safe" itself is allowAllSafe.ts):
 *  - the list is frozen when the confirmation opens; a request that arrives later is never in it;
 *  - at send time each frozen request is checked again against the store and sent only if it is still safe, still pending and still its
 *    chat's newest request; anything else stays waiting;
 *  - the countdown lives in this module, not in the component, so it never repeats a send. Ticket 1183: leaving the page, switching
 *    chats, or the window losing focus does not undo it. It is dropped only when a pressed request is gone or replaced, its chat
 *    is stopped or archived, the host connection drops, or the app is quitting;
 *  - a failed answer leaves that request waiting and says why; the rest still go through.
 */

interface Item { id: string; sessionId: string; /** Where it runs. */ folder: string; chat: string; what: string; /** The request itself: the list shows what would run, whole. */ ask: Permission; /** The same words in two chats are one group; other words are another request. */ key: string; why: string | null }
interface Outcome { allowed: number; skipped: number; failed: number; undone: boolean; why?: string }
type Phase = 'idle' | 'confirm' | 'undo' | 'result';

interface Flow {
  phase: Phase;
  items: Item[];
  ticked: Record<string, boolean>;
  deadline: number;
  outcome: Outcome | null;
  /** Requests already sent or counting down: not offered again while the host catches up. */
  excluded: Record<string, true>;
  /** Why a request could not be allowed (read by the Needs you row of that request). */
  failures: Record<string, string>;
}

const EMPTY: Flow = { phase: 'idle', items: [], ticked: {}, deadline: 0, outcome: null, excluded: {}, failures: {} };
const useFlow = create<Flow>(() => EMPTY);

let timer: ReturnType<typeof setTimeout> | undefined;
let deps: { client: HostClient; store: IdxStore } | undefined;
let watchStop: (() => void) | undefined;
/** The confirmation's "left the Inbox" listener. One at a time: opening again replaces it. */
let confirmStop: (() => void) | undefined;
let toastId: string | undefined;
let inlineUndo = false;

const clearTimer = (): void => { if (timer !== undefined) { clearTimeout(timer); timer = undefined; } };
const clearWatch = (): void => { watchStop?.(); watchStop = undefined; };
const stopConfirmWatch = (): void => { confirmStop?.(); confirmStop = undefined; };
const dismissToast = (): void => {
  if (toastId === undefined) return;
  useToasts.getState().dismiss(toastId);
  toastId = undefined;
};

function showUndoToast(): void {
  if (inlineUndo || toastId !== undefined) return;
  const s = useFlow.getState();
  if (s.phase !== 'undo') return;
  const chosen = s.items.filter((i) => s.ticked[i.id]);
  const seconds = Math.max(1, Math.ceil(ALLOW_ALL_SAFE.undoMs / ALLOW_ALL_SAFE.secondMs));
  toastId = toast({
    title: `${ALLOW_ALL_SAFE.copy.button(chosen.length)} · ${ALLOW_ALL_SAFE.copy.allowing(chosen.length, seconds)}`,
    undo: true,
    tone: 'neutral',
    durationMs: ALLOW_ALL_SAFE.undoMs + ALLOW_ALL_SAFE.secondMs,
    action: { label: ALLOW_ALL_SAFE.copy.undo, onClick: () => undo() },
    secondaryAction: { label: ALLOW_ALL_SAFE.copy.sendNow, onClick: () => { void send(); } },
  });
}

/** The button's undo line is up, so the toast stays down. When the line goes, the toast takes over if the window is still open. */
function setInlineUndo(on: boolean): void {
  inlineUndo = on;
  if (on) dismissToast();
  else showUndoToast();
}

/** For tests: forget everything, including a pending countdown. */
export function resetAllowAllSafe(): void { clearTimer(); clearWatch(); stopConfirmWatch(); dismissToast(); inlineUndo = false; deps = undefined; useFlow.setState(EMPTY, true); }

/** The reason this request could not be allowed by Allow all safe, in words (null = no failure). For the Needs you row of that request. */
export function useAllowFailure(permissionId: string): string | null {
  const reason = useFlow((s) => s.failures[permissionId]);
  if (reason === undefined) return null;
  return reason.endsWith('not sent.') ? reason : ALLOW_ALL_SAFE.copy.failed(reason);
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
/** What would run: a command by itself, anything else by its tool, its title and every argument. */
const askKey = (p: Permission): string => (p.tool === 'Bash' ? toolSummary(p.tool, p.input) : JSON.stringify([p.tool, askName(p), p.input]));
/** The line over a request that is not a command: its own title, else the tool in plain words. */
const askName = (p: Permission): string => p.title ?? p.displayName ?? plainMcpRecord(p.tool) ?? toolTitle(p.tool, p.input);
const messageOf = (e: unknown): string => (errorMessage(e)) || ALLOW_ALL_SAFE.copy.unknownReason;

/** Send every ticked, still-safe request, in parallel. Runs once per batch (the phase leaves 'undo' before the first call). */
async function send(): Promise<void> {
  const flow = useFlow.getState();
  if (flow.phase !== 'undo' || !deps) return;
  clearTimer();
  clearWatch();
  dismissToast();
  const { client, store } = deps;
  // Check again, now: only what is still its chat's newest request and still safe goes.
  const stillSafe = new Set(safeRequests(store.getState()).map((p) => p.id));
  const wanted = flow.items.filter((i) => flow.ticked[i.id]);
  const toSend = wanted.filter((i) => stillSafe.has(i.id));
  const skipped = wanted.length - toSend.length;
  const excluded = { ...flow.excluded };
  for (const i of wanted) if (!stillSafe.has(i.id)) delete excluded[i.id];
  useFlow.setState({ phase: 'result', outcome: { allowed: 0, skipped, failed: 0, undone: false }, excluded });
  for (const i of toSend) markAnsweredHere(i.id);
  const results = await Promise.all(toSend.map((i) =>
    client.call('session.answerPermission', { sessionId: i.sessionId, permissionId: i.id, decision: 'allow' }).then(
      () => { clearAnswerDraft(i.id); return null; },
      (e: unknown) => { unmarkAnsweredHere(i.id); return messageOf(e); },
    )));
  const failures: Record<string, string> = {};
  const after = { ...useFlow.getState().excluded };
  results.forEach((reason, n) => { const id = toSend[n]!.id; if (reason !== null) { failures[id] = reason; delete after[id]; } });
  const failed = Object.keys(failures).length;
  useFlow.setState((s) => ({ outcome: { allowed: toSend.length - failed, skipped, failed, undone: false }, failures: { ...s.failures, ...failures }, excluded: after }));
}

function closeFlow(): void {
  clearTimer();
  clearWatch();
  stopConfirmWatch();
  dismissToast();
  useFlow.setState({ phase: 'idle', items: [], ticked: {}, outcome: null });
}

function undo(): void {
  const s = useFlow.getState();
  if (s.phase !== 'undo') return;
  clearTimer();
  clearWatch();
  dismissToast();
  const excluded = { ...s.excluded };
  for (const i of s.items) delete excluded[i.id];
  useFlow.setState({ phase: 'result', excluded, outcome: { allowed: 0, skipped: 0, failed: 0, undone: true } });
}

/** Drop the whole batch. Nothing is sent. The result line says why. */
function dropBatch(why: string): void {
  const s = useFlow.getState();
  if (s.phase !== 'undo') return;
  clearTimer();
  clearWatch();
  dismissToast();
  const excluded = { ...s.excluded };
  for (const i of s.items) delete excluded[i.id];
  useFlow.setState({ phase: 'result', excluded, outcome: { allowed: 0, skipped: 0, failed: 0, undone: true, why } });
}

function itemWhy(st: IdxState, item: Item): string | null {
  if (st.connection === 'closed') return PRESSED_ALLOW.disconnected;
  if (st.pendingArchive[item.sessionId] || st.sessions[item.sessionId]?.archived) return PRESSED_ALLOW.archived;
  if (isChatStopped(st, item.sessionId)) return PRESSED_ALLOW.stopped;
  const list = st.permissions[item.sessionId];
  if (list === undefined) return null;
  const current = list.find((p) => p.id === item.id);
  if (!current) return PRESSED_ALLOW.gone;
  const what = oneLine(current.title ?? toolSummary(current.tool, current.input));
  if (what !== item.what || askKey(current) !== item.key) return PRESSED_ALLOW.replaced;
  return null;
}

/** One request in the batch can no longer be sent. The others keep their window. */
function dropItem(item: Item, why: string): void {
  const s = useFlow.getState();
  if (s.phase !== 'undo' || !s.ticked[item.id]) return;
  const ticked = { ...s.ticked, [item.id]: false };
  const excluded = { ...s.excluded };
  delete excluded[item.id];
  const failures = { ...s.failures, [item.id]: why };
  const still = s.items.some((i) => ticked[i.id]);
  if (!still) {
    clearTimer();
    clearWatch();
    dismissToast();
    useFlow.setState({ phase: 'result', ticked, excluded, failures, outcome: { allowed: 0, skipped: 0, failed: 0, undone: true, why } });
    return;
  }
  useFlow.setState({ ticked, excluded, failures });
}

const isPressed = (e: PendingEntry | undefined): boolean => e !== undefined && e.state !== 'failed';

/**
 * The state the Inbox button, its confirmation and the palette share. `count` is what the button says; `open()` opens the confirmation
 * with the requests that are safe right now (nothing when none are). The palette command calls `open()`; it also brings the Inbox up.
 */
export function useAllowAllSafe(): { count: number; open(): void; close(): void; phase: Phase } {
  const store = useIdxStore();
  const client = useClient();
  const actions = useActionsOr();
  const key = useIdx((s) => safeRequests(s).map((p) => p.id).join(' '));
  // ticket 2019: a request already pressed (its Undo window, or sent) is not offered a second time.
  const pressed = usePending((s) => s.entries);
  const excluded = useFlow((s) => s.excluded);
  const phase = useFlow((s) => s.phase);
  const count = key === '' ? 0 : key.split(' ').filter((id) => excluded[id] === undefined && !isPressed(pressed[id])).length;
  const open = useCallback(() => {
    const st = store.getState();
    const skip = useFlow.getState().excluded;
    const items: Item[] = safeRequests(st).filter((p) => skip[p.id] === undefined && !isPressed(usePending.getState().entries[p.id])).map((p) => {
      const session = st.sessions[p.sessionId]!;
      return {
        id: p.id, sessionId: p.sessionId, folder: requestFolder(p) ?? tildePath(st.projects[session.projectId]?.path ?? ''),
        chat: sessionLabel(session), what: oneLine(p.title ?? toolSummary(p.tool, p.input)), ask: p, key: askKey(p), why: riskReason(p),
      };
    });
    if (items.length === 0) return;
    deps = { client, store };
    clearTimer();
    stopConfirmWatch();
    useFlow.setState({ phase: 'confirm', items, ticked: Object.fromEntries(items.map((i) => [i.id, true])), outcome: null });
    actions?.openHome();
    // ticket 1183 (R2-29): the confirmation never outlives the page it was opened on; any other view closes it.
    confirmStop = store.subscribe((st) => {
      if (useFlow.getState().phase !== 'confirm') { stopConfirmWatch(); return; }
      if (st.view !== 'home') { stopConfirmWatch(); closeFlow(); }
    });
  }, [store, client, actions]);
  return { count, open, close: closeFlow, phase };
}

function start(client: HostClient, store: IdxStore): void {
  const s = useFlow.getState();
  const chosen = s.items.filter((i) => s.ticked[i.id]);
  if (s.phase !== 'confirm' || chosen.length === 0) return;
  deps = { client, store };
  const excluded = { ...s.excluded };
  for (const i of chosen) excluded[i.id] = true;
  const failures = { ...s.failures };
  for (const i of chosen) delete failures[i.id];
  useFlow.setState({ phase: 'undo', deadline: Date.now() + ALLOW_ALL_SAFE.undoMs, excluded, failures });
  timer = setTimeout(() => { void send(); }, ALLOW_ALL_SAFE.undoMs);
  clearWatch();
  watchStop = store.subscribe((st) => {
    const flow = useFlow.getState();
    if (flow.phase !== 'undo') { clearWatch(); return; }
    if (st.connection === 'closed') { dropBatch(PRESSED_ALLOW.disconnected); return; }
    for (const item of flow.items) {
      if (!flow.ticked[item.id]) continue;
      const why = itemWhy(st, item);
      if (why === PRESSED_ALLOW.disconnected) { dropBatch(why); return; }
      if (why) dropItem(item, why);
    }
  });
  const quit = (): void => dropBatch(PRESSED_ALLOW.quitting);
  window.addEventListener('beforeunload', quit);
  const prev = watchStop;
  watchStop = () => { prev?.(); window.removeEventListener('beforeunload', quit); };
  showUndoToast();
}

const C = ALLOW_ALL_SAFE.copy;
const secondsLeft = (deadline: number, now: number): number => Math.max(0, Math.ceil((deadline - now) / ALLOW_ALL_SAFE.secondMs));

/** The "Allow all safe (N)" button for the Inbox top strip, with its confirmation, undo line and result line right under it. */
export function AllowAllSafeButton({ className }: { className?: string }) {
  const { count, open, phase } = useAllowAllSafe();
  const flow = useFlow();
  const store = useIdxStore();
  const client = useClient();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (phase !== 'undo') return;
    setInlineUndo(true);
    return () => setInlineUndo(false);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'result') return;
    const t = setTimeout(closeFlow, C.resultMs);
    let listen = 0;
    const onDown = (): void => closeFlow();
    const arm = window.setTimeout(() => { listen = 1; window.addEventListener('pointerdown', onDown); }, 0);
    return () => { clearTimeout(t); clearTimeout(arm); if (listen) window.removeEventListener('pointerdown', onDown); };
  }, [phase]);
  useEffect(() => {
    if (phase !== 'undo') return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ALLOW_ALL_SAFE.tickMs);
    return () => clearInterval(t);
  }, [phase]);

  const cancel = useRef<HTMLButtonElement>(null);
  const chosen = flow.items.filter((i) => flow.ticked[i.id]);
  const showButton = count > 0 && phase !== 'undo';
  if (!showButton && phase === 'idle') return null;

  return (
    <div data-testid="allow-all-safe-root" className={cn('relative inline-flex flex-col items-end', className)}>
      {showButton ? (
        <Tooltip label={C.buttonHint}><Button data-testid="allow-all-safe" variant="secondary" size="sm" className={CARD_BUTTON} aria-label={WORDS.inbox.allowAllSafe(count)} aria-expanded={phase === 'confirm'} onClick={open}>
          <span data-testid="allow-all-safe-count" className="tabular-nums">{WORDS.inbox.allowAllSafe(count)}</span>
        </Button></Tooltip>
      ) : null}
      {/* ticket 2032: one row per request under the command it runs; the same command in several chats is shown once. */}
      <Dialog open={phase === 'confirm'} onOpenChange={(on) => { if (!on) closeFlow(); }} title={C.confirmTitle(chosen.length)} hideTitle variant="confirm" initialFocusRef={cancel} className="max-w-[calc(var(--spacing)*150)]">
        <div data-testid="allow-all-safe-confirm" data-request-card className="flex min-w-0 flex-col gap-3 p-4">
          <p aria-hidden className="card-title">{C.confirmTitle(chosen.length)}</p>
          <p className="type-meta text-subtle-foreground">{C.confirmNote}</p>
          {groups(flow.items).map((g) => (
            <section key={g[0]!.id} className="flex min-w-0 flex-col gap-1.5 border-t border-separator pt-2.5">
              <p className="flex min-w-0 items-baseline gap-1 type-meta text-subtle-foreground"><RiskLabel tier="low" className="request-kind text-meta shrink-0 self-center" />{g[0]!.why ? <span className="min-w-0">· {g[0]!.why}</span> : null}</p>
              {g[0]!.ask.tool === 'Bash' ? <CodeWell text={g[0]!.key} calm /> : <><p className="type-verb min-w-0 wrap-anywhere text-foreground">{askName(g[0]!.ask)}</p><PermissionBody permission={g[0]!.ask} /></>}
              <ul className="flex flex-col">
                {g.map((i) => (
                  <li key={i.id} data-testid="allow-all-safe-item" data-permission={i.id} data-session={i.sessionId} className="-ml-1.5 flex min-w-0 items-center gap-0.5">
                    <Check
                      data-testid="allow-all-safe-tick"
                      aria-label={C.pick(`${i.chat}: ${i.what}`)}
                      checked={flow.ticked[i.id] === true}
                      onChange={() => useFlow.setState((s) => ({ ticked: { ...s.ticked, [i.id]: !s.ticked[i.id] } }))}
                    />
                    <span className="min-w-0 flex-1 wrap-anywhere type-ui"><b className="type-verb text-foreground">{i.chat}</b>{i.folder ? <span className="type-meta text-subtle-foreground"> · {i.folder}</span> : null}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div data-answer-row className="flex items-center justify-end gap-2">
            <Button ref={cancel} size="sm" data-testid="allow-all-safe-cancel" variant="secondary" onClick={closeFlow}>{C.confirmCancel} <KeyHint keys="esc" /></Button>
            <Button size="sm" variant="primary" data-testid="allow-all-safe-go" disabled={chosen.length === 0} onClick={() => start(client, store)}>{C.confirmGo(chosen.length)}</Button>
          </div>
        </div>
      </Dialog>
      {phase === 'undo' ? (
        <div data-testid="allow-all-safe-undo" role="status" className="flex items-center gap-2 text-sm text-foreground">
          <span>{C.allowing(chosen.length, secondsLeft(flow.deadline, now))}</span>
          <Button data-testid="allow-all-safe-undo-btn" variant="secondary" size="sm" onClick={undo}>{C.undo}</Button>
          <Button data-testid="allow-all-safe-send-now" variant="ghost" size="sm" onClick={() => { void send(); }}>{C.sendNow}</Button>
        </div>
      ) : null}
      {phase === 'result' && flow.outcome ? <ResultLine outcome={flow.outcome} /> : null}
    </div>
  );
}

/** The requests by what they run and why it is safe, in the order they came. */
function groups(items: readonly Item[]): Item[][] {
  const by = new Map<string, Item[]>();
  for (const i of items) { const k = JSON.stringify([i.key, i.why]); by.set(k, [...(by.get(k) ?? []), i]); }
  return [...by.values()];
}

function ResultLine({ outcome }: { outcome: Outcome }) {
  const parts = outcome.why
    ? [outcome.why]
    : outcome.undone
    ? [C.undone]
    : [outcome.allowed > 0 ? C.allowed(outcome.allowed) : '', outcome.skipped > 0 ? C.skipped(outcome.skipped) : '', outcome.failed > 0 ? C.failedSummary(outcome.failed) : ''].filter(Boolean);
  return (
    <div data-testid="allow-all-safe-result" role="status" className={cn('flex items-center gap-2 text-sm', outcome.failed > 0 ? 'text-attn-error-foreground' : 'text-muted-foreground')}>
      <span>{parts.join(' ')}</span>
      <Button variant="ghost" size="sm" onClick={closeFlow}>{C.dismiss}</Button>
    </div>
  );
}
