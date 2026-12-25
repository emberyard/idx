import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { allowStep, alwaysAllowOffered, allowingRow, answerFailure, friendlyRpc, APPROVAL_TEST_IDS, commandClippedOnCard, createPendingAllows, denyNoteMessage, riskOf, type AllowSend, type ArmedAllow, type Risk } from '@idx/phone-core';
import { combineApproval, judgeContextFromWire, type JudgeContext } from '@idx/protocol/approvals';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { type Answer, answeredElsewhere, answerWord, clearAnswerUnsent, markAnsweredElsewhere, markAnswerUnsent, resetUnsent, setUnsentListener, answerUnsent, forgetRequest } from '../unsent';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { requestDetail } from '../steps';
import { Button, CardHead, IconButton, Input, Notice, RiskChip, Sheet, SheetActions, SheetSub, Toast } from '../kit';
import { Icon } from './icons';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

/** The words of "Say what to do instead", by request and what it asks: closing the sheet loses nothing. Only Deny sends them. */
const noteWords = new Map<string, string>();

const A = PHONE_REMOTE.app;
/** How long the Copy button shows its check mark. */
const COPIED_MS = 1500;
const C = PHONE_CHAT_V2.copy;
const W = PHONE_WEB.copy.approval;
/** A command longer than this folds to a few lines, with Show the whole command (a sheet always shows all of it). */
const FOLD_CHARS = 240;

function shellOf(p: Pick<Permission, 'tool' | 'input'>): string | null {
  const command = (p.input as { command?: unknown } | null)?.command;
  return p.tool === 'Bash' && typeof command === 'string' ? command : null;
}

function ctxOf(p: Permission, overlay?: JudgeContext | null): JudgeContext | null {
  if (overlay?.cwd && overlay.home) return overlay;
  if (p.judgeCwd && p.judgeHome) return judgeContextFromWire(p.judgeCwd, p.judgeHome);
  return null;
}

/** The level and sentence the card shows. The host level is a floor. */
export function shownApproval(p: Permission, overlay?: JudgeContext | null): { level: 'safe' | 'caution' | 'serious'; reason: string | null } {
  return combineApproval(shellOf(p), p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, !!p.held, ctxOf(p, overlay));
}

/** A Bypass-held request stays high. The command may raise the host level and may not lower it. */
export const riskFor = (p: Permission, overlay?: JudgeContext | null): Risk => {
  if (p.held) return 'high';
  const shown = shownApproval(p, overlay);
  if (shellOf(p) || p.risk) return shown.level === 'serious' ? 'high' : shown.level === 'safe' ? 'low' : 'medium';
  return riskOf(p);
};

/** The risk in words on a tinted pill (never colour alone): Low (grey), Medium (amber) or High (red). */
export function RiskPill({ risk }: { risk: Risk }) {
  const text = risk === 'high' ? PHONE_WORDS.risk.serious : risk === 'medium' ? PHONE_WORDS.risk.caution : PHONE_WORDS.risk.safe;
  return <RiskChip risk={risk} data-testid="risk-pill">{text}</RiskChip>;
}

/** Why the Mac thinks this is risky, in ink. The risk chip carries the colour (IDX-1185 PH-09). */
export function RiskReason({ p, risk }: { p: Permission; risk: Risk }) {
  const derived = shownApproval(p);
  const text = p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : derived.reason;
  if (!text) return null;
  return <p className="risk-line" data-testid={p.held ? 'held' : 'risk-reason'} data-risk={risk}>{text}</p>;
}

/**
 * IDX-1185 PH-01: the undo window lives here, not in a card. Leaving the chat does not cancel it and does not send it.
 * A send happens once, only after a press, and only for that request. Losing the Mac or closing the page drops every armed Allow.
 */
const allowTitles = new Map<string, string>();
let allowSender: (item: AllowSend) => void = () => {};
let allowVersion = 0;
const allowListeners = new Set<() => void>();
function bumpAllows(): void {
  allowVersion += 1;
  for (const listener of allowListeners) listener();
}

export { answerUnsent, answerWord, clearAnswerUnsent, markAnswerUnsent, answeredElsewhere } from '../unsent';
setUnsentListener(bumpAllows);

/**
 * One place that settles a failed answer. The Mac did not get it: keep it for Try again. The Mac already has an answer: the card
 * says so and can be dismissed. Any other refusal: the card stays and shows why.
 */
export function settleAnswerFailure(err: unknown, requestId: string, answer: Answer): string | null {
  const raw = err instanceof Error ? err.message : String(err);
  const kind = answerFailure(raw);
  if (kind === 'unreached') { markAnswerUnsent(requestId, answer); return null; }
  if (kind === 'answered') { clearAnswerUnsent(requestId); markAnsweredElsewhere(requestId); return null; }
  return friendlyRpc(raw).text;
}

/**
 * Ticket 1818: Deny on the undo row goes through the same settling as the card. A Deny that did not reach the Mac is kept as unsent,
 * so the request's card says so and offers Try again; it never looks as if the Deny worked.
 */
async function denyFromToast(conn: ReturnType<typeof useConn>, sessionId: string, requestId: string): Promise<void> {
  try {
    await conn.call('session.answerPermission', { id: sessionId, permissionId: requestId, decision: 'deny' });
    clearAnswerUnsent(requestId);
  } catch (e) {
    if (settleAnswerFailure(e, requestId, { decision: 'deny' }) !== null) markAnswerUnsent(requestId, { decision: 'deny' });
  }
}

const pendingAllows = createPendingAllows((item) => {
  bumpAllows();
  allowSender(item);
});

/** Ticket 1961: an Allow dropped inside its Undo time never went: the card says so and offers Try again. */
function dropArmedAllows(): void {
  for (const item of pendingAllows.list()) markAnswerUnsent(item.requestId, { decision: 'allow' });
  pendingAllows.dropAll();
  bumpAllows();
}

export function setAllowSender(send: (item: AllowSend) => void): void {
  allowSender = send;
}

export function resetPendingAllows(): void {
  pendingAllows.dropAll();
  allowTitles.clear();
  resetUnsent();
  bumpAllows();
}

export function pressPendingAllow(requestId: string, sessionId: string, title: string): boolean {
  allowTitles.set(requestId, title);
  const ok = pendingAllows.pressAllow(requestId, sessionId);
  bumpAllows();
  return ok;
}

export function pressPendingAllowAll(items: readonly (AllowSend & { title?: string })[]): string | null {
  for (const item of items) if (item.title) allowTitles.set(item.requestId, item.title);
  const id = pendingAllows.pressAllowAll(items);
  bumpAllows();
  return id;
}

export function useAllowVersion(): number {
  return useSyncExternalStore((cb) => { allowListeners.add(cb); return () => { allowListeners.delete(cb); }; }, () => allowVersion);
}

let allowHosts = 0;
const hostListeners = new Set<() => void>();
function addAllowHost(delta: number): void {
  allowHosts = Math.max(0, allowHosts + delta);
  for (const listener of hostListeners) listener();
}
function useAllowHosted(): boolean {
  return useSyncExternalStore((cb) => { hostListeners.add(cb); return () => { hostListeners.delete(cb); }; }, () => allowHosts > 0);
}

function AllowToast({ rows, batch }: { rows: readonly ArmedAllow[]; batch: boolean }) {
  const conn = useConn();
  const first = rows[0];
  if (!first) return null;
  const seconds = pendingAllows.secondsLeft(first.requestId);
  const row = allowingRow(seconds);
  const titles = rows.map((item) => allowTitles.get(item.requestId)).filter((title): title is string => !!title);
  const undo = () => {
    if (batch && first.batchId) pendingAllows.undoBatch(first.batchId);
    else pendingAllows.undo(first.requestId);
    bumpAllows();
  };
  const runNow = () => {
    if (batch && first.batchId) pendingAllows.runNowBatch(first.batchId);
    else pendingAllows.runNow(first.requestId);
    bumpAllows();
  };
  return (
    <div data-batch={batch ? first.batchId ?? '' : undefined}>
      <Toast variant="undo" data-testid={APPROVAL_TEST_IDS.undo} actionLabel={row.undo} actionTestId={APPROVAL_TEST_IDS.undoButton} onAction={undo}>{row.line}</Toast>
      {titles.length > 0 ? <ul data-testid="allow-undo-list">{titles.map((title) => <li key={title}>{title}</li>)}</ul> : null}
      <Button small variant="quiet" data-testid={APPROVAL_TEST_IDS.deny} onClick={() => { pendingAllows.deny(first.requestId); bumpAllows(); void denyFromToast(conn, first.sessionId, first.requestId); }}>{PHONE_WORDS.buttons.deny}</Button>
      <Button small variant="quiet" data-testid={APPROVAL_TEST_IDS.runNow} onClick={runNow}>{row.runNow}</Button>
    </div>
  );
}

/** The undo rows for every armed Allow. Mounted once on the app so they stay up after the chat unmounts. A card mounts the same rows only when the app host is absent (unit tests). */
export function PendingAllowToasts({ host = false, only }: { host?: boolean; only?: string }) {
  const version = useAllowVersion();
  void version;
  const hosted = useAllowHosted();
  useEffect(() => {
    if (!host) return undefined;
    addAllowHost(1);
    const tick = setInterval(() => { if (pendingAllows.list().length > 0) bumpAllows(); }, ALLOW_ALL_SAFE.tickMs);
    const hide = () => dropArmedAllows();
    window.addEventListener('pagehide', hide);
    return () => {
      addAllowHost(-1);
      clearInterval(tick);
      window.removeEventListener('pagehide', hide);
    };
  }, [host]);
  if (!host && hosted) return null;
  const rows = pendingAllows.list().filter((item) => !only || item.requestId === only);
  const batches = new Map<string, ArmedAllow[]>();
  const singles: ArmedAllow[] = [];
  for (const item of rows) {
    if (item.batchId) {
      const group = batches.get(item.batchId) ?? [];
      group.push(item);
      batches.set(item.batchId, group);
    } else singles.push(item);
  }
  if (rows.length === 0) return null;
  return (
    <div data-testid="pending-allows" style={host ? { position: 'fixed', left: 16, right: 16, top: 'calc(env(safe-area-inset-top) + 56px)', zIndex: 40 } : undefined}>
      {singles.map((item) => <AllowToast key={item.requestId} rows={[item]} batch={false} />)}
      {[...batches.entries()].map(([id, group]) => <AllowToast key={id} rows={group} batch />)}
    </div>
  );
}

/** Binds the shared store to this phone's connection and drops armed Allows when the Mac goes away. */
export function PendingAllowHost() {
  const conn = useConn();
  const state = usePhone((s) => s.conn);
  const prev = useRef(state);
  useEffect(() => {
    setAllowSender((item) => {
      void conn.call('session.answerPermission', { id: item.sessionId, permissionId: item.requestId, decision: 'allow' }).then(() => clearAnswerUnsent(item.requestId), (e: unknown) => { settleAnswerFailure(e, item.requestId, { decision: 'allow' }); });
    });
  }, [conn]);
  useEffect(() => {
    if (prev.current === 'online' && state !== 'online') dropArmedAllows();
    prev.current = state;
  }, [state]);
  return <PendingAllowToasts host />;
}

/** "Command" with Copy, the whole command wrapped (never sideways); a long one folds behind Show the whole command. */
export function CommandWell({ text, fold = true, testId = 'command' }: { text: string; fold?: boolean; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const folded = fold && !open && text.length > FOLD_CHARS;
  return (
    <div className="cmd">
      <div className="cmd-bar">
        <span className="cmd-label">{W.command}</span>
        {fold && text.length > FOLD_CHARS ? <Button variant="quiet" data-testid="command-all" onClick={() => setOpen((v) => !v)}>{open ? PHONE_NATIVE.approval.showLess : W.showAll}</Button> : null}
        <IconButton variant="quiet" aria-label={copied ? W.copied : W.copy} onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), COPIED_MS); }, () => undefined); }}><Icon name={copied ? 'check' : 'copy'} /></IconButton>
      </div>
      <pre className={`cmd-text${folded ? ' cmd-folded' : ''}`} data-testid={testId}><code>{text}</code></pre>
    </div>
  );
}


/** Remove a request's card from the chat and from the Inbox. */
export function dropPermissionCard(sessionId: string, requestId: string): void {
  forgetRequest(requestId);
  usePhone.setState((s) => {
    const chat = s.chats[sessionId];
    const gone = s.waiting[sessionId];
    const { [sessionId]: _w, ...rest } = s.waiting;
    const waiting = gone && gone.id === requestId ? rest : s.waiting;
    return chat ? { chats: { ...s.chats, [sessionId]: { ...chat, pending: chat.pending.filter((p) => p.id !== requestId) } }, waiting } : { waiting };
  });
}

/** The Mac already has an answer for this request: say so in plain words and let the person clear the card. */
export function AnsweredNotice({ sessionId, requestId }: { sessionId: string; requestId: string }) {
  return (
    <div role="alert" data-testid="answer-elsewhere">
      <p className="muted">{W.answeredElsewhere}</p>
      <div className="actions actions-row">
        <Button variant="primary" data-testid="answer-dismiss" onClick={() => dropPermissionCard(sessionId, requestId)}>{W.dismiss}</Button>
      </div>
    </div>
  );
}

/**
 * The answer buttons of a tool request, shared by the chat card and the Inbox card, by the shared rule (`allowStep`), in fixed slots (IDX-1163): Later, then Deny, then Allow or Review rightmost:
 * low risk sends after a 5 s Undo; medium sends at once when the chat card shows the whole command, else opens a sheet with it; high shows
 * Review instead of Allow, which opens "Read this before you allow it" with a one-tap Allow (in the Inbox, Review opens the chat).
 * Deny and Always allow are one tap (IDX-1343, the Mac's rule).
 */
export function ToolActions({ p, sessionId, variant, onLater, onReview, ctx = null, primaryOnly = false, drawn = true }: { p: Permission; sessionId: string; variant: 'chat' | 'inbox'; onLater?: () => void; onReview?: () => void; ctx?: JudgeContext | null; /** IDX-1592: a compact Inbox row shows the one primary button (Allow, or Review for high risk); Deny stays in the full card. */ primaryOnly?: boolean; /** Ticket 2012: false where these buttons stand without the command (the strip above the keyboard). Allow is then Review, and `onReview` shows the full card. */ drawn?: boolean }) {
  void onLater;
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: 'medium' | 'high'; decision: PermissionDecision } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const version = useAllowVersion();
  void version;
  const hosted = useAllowHosted();
  const armed = pendingAllows.list().some((item) => item.requestId === p.id);
  const missed = answerUnsent(p.id);
  const elsewhere = answeredElsewhere(p.id);
  useEffect(() => {
    setAllowSender((item) => {
      void conn.call('session.answerPermission', { id: item.sessionId, permissionId: item.requestId, decision: 'allow' }).then(() => clearAnswerUnsent(item.requestId), (e: unknown) => { settleAnswerFailure(e, item.requestId, { decision: 'allow' }); });
    });
  }, [conn]);
  const risk = riskFor(p, ctx);
  const high = risk === 'high';
  const title = p.title ?? p.displayName ?? p.tool;
  const command = requestDetail(p.input) ?? p.description ?? title;
  const noteKey = `${sessionId} ${p.id} ${command}`;

  const answer = async (decision: PermissionDecision, message?: string) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision, ...(message ? { message } : {}) });
      clearAnswerUnsent(p.id);
    } catch (e) {
      setError(settleAnswerFailure(e, p.id, { decision, ...(message ? { message } : {}) }));
    } finally {
      // IDX-942: never left disabled. An answered card goes away with its permission event; if that event is lost, the buttons work again.
      setBusy(false);
    }
  };
  // IDX-1343: the whole command is on the chat card when its well does not fold it. A compact Inbox row does not draw the command, the full Inbox card
  // cuts a long one; there only Low is allowed from the card (with its Undo), as before.
  const seen = variant === 'chat' ? drawn && command.length <= FOLD_CHARS : !primaryOnly && !commandClippedOnCard(command);
  const whole = seen && (variant === 'chat' || risk === 'low');
  const step = allowStep(risk, whole);
  const request = (decision: PermissionDecision) => {
    setError(null);
    // Always allow is one tap, as on the Mac (never offered for High).
    if (decision === 'always') { if (alwaysAllowOffered(p, risk)) { pendingAllows.undo(p.id); bumpAllows(); void answer('always'); } return; }
    if (step === 'undo') { pressPendingAllow(p.id, sessionId, title); return; }
    if (step === 'send') { void answer('allow'); return; }
    // Review: the whole request first. A high-risk one, or one this Inbox card does not show whole, is read in its chat.
    // The strip above the keyboard hands over to the full card too: a sheet of its own would close with the keys.
    if (!drawn || (variant === 'inbox' && (high || !seen))) onReview?.();
    else setSheet({ kind: high ? 'high' : 'medium', decision });
  };
  const send = (d: PermissionDecision) => { setSheet(null); void answer(d); };
  const openNote = () => { if (online) setNote(noteWords.get(noteKey) ?? ''); };
  const sendNote = () => {
    const message = denyNoteMessage(note ?? '');
    setNote(null);
    noteWords.delete(noteKey);
    pendingAllows.undo(p.id);
    bumpAllows();
    void answer('deny', message);
  };

  return (
    <>
      {elsewhere ? <AnsweredNotice sessionId={sessionId} requestId={p.id} /> : missed ? (
        <div role="alert" data-testid="answer-unsent">
          <p className="error-text">{W.unsentFor(answerWord(missed.decision))}</p>
          <div className="actions actions-row">
            <Button variant="primary" data-testid="answer-retry" disabled={busy || !online} onClick={() => void answer(missed.decision, missed.message)}>{W.unsentRetry}</Button>
            <Button variant="quiet" data-testid="answer-change" disabled={busy} onClick={() => clearAnswerUnsent(p.id)}>{W.changeAnswer}</Button>
          </div>
        </div>
      ) : error ? <p className="error-text" role="alert">{error}</p> : null}
      {missed || elsewhere ? null : armed ? (hosted ? null : <PendingAllowToasts only={p.id} />) : (
        <div className={`actions${variant === 'inbox' ? ' actions-row' : ''}`}>
          {primaryOnly ? null : <Button data-testid={APPROVAL_TEST_IDS.deny} disabled={busy || !online}
            onClick={() => { pendingAllows.undo(p.id); bumpAllows(); void answer('deny'); }}>{PHONE_WORDS.buttons.deny}</Button>}
          {high
            ? <Button variant="primary" data-testid={APPROVAL_TEST_IDS.review} disabled={busy || (!online && variant === 'chat')} onClick={() => request('allow')}>{PHONE_WORDS.buttons.review}</Button>
            : <Button variant="primary" data-testid={APPROVAL_TEST_IDS.allow} disabled={busy || !online} onClick={() => request('allow')}>{step === 'review' ? PHONE_WORDS.buttons.review : PHONE_WORDS.buttons.allow}</Button>}
          {variant === 'chat' && step !== 'review' && alwaysAllowOffered(p, risk) ? <Button variant="quiet" wide className="always-allow" data-testid={APPROVAL_TEST_IDS.always} disabled={busy || !online} onClick={() => request('always')}>{W.alwaysChat}</Button> : null}
        </div>
      )}
          {missed || elsewhere || armed || primaryOnly || !drawn ? null : <Button variant="quiet" wide data-testid="deny-with-note" disabled={busy || !online} onClick={openNote}>{APPROVAL_FLOW.copy.denyNote}</Button>}
      {note !== null ? (
        <Sheet variant="tall" onClose={() => setNote(null)} aria-labelledby={`deny-note-${p.id}`} data-testid="deny-note-sheet">
          <h2 id={`deny-note-${p.id}`}>{APPROVAL_FLOW.copy.denyNote}</h2>
          <Input aria-label={APPROVAL_FLOW.copy.denyNote} data-testid={APPROVAL_TEST_IDS.denyNote} value={note} onChange={(e) => { noteWords.set(noteKey, e.target.value); setNote(e.target.value); }} />
          <SheetActions layout="stack">
            <Button size="big" variant="primary" data-testid="deny-note-send" disabled={busy || !online} onClick={sendNote}>{PHONE_WORDS.buttons.deny}</Button>
            <Button size="big" variant="quiet" onClick={() => setNote(null)}>{C.confirmCancel}</Button>
          </SheetActions>
        </Sheet>
      ) : null}
      {sheet ? (
        <Sheet variant={sheet.kind === 'high' ? 'review' : 'confirm'} onClose={() => setSheet(null)} aria-labelledby={`allow-${p.id}`} data-testid="allow-confirm">
            {sheet.kind === 'high' ? (
              <>
                <span className="needs-label needs-label-ink"><i aria-hidden />{PHONE_WORDS.risk.serious}</span>
                <h2 id={`allow-${p.id}`}>{W.seriousTitle}</h2>
                <SheetSub>{title}</SheetSub>
                <p className="risk-block">{p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : p.risk?.reason ?? W.highLine}</p>
                <CommandWell text={command} fold={false} testId="allow-confirm-command" />
                <SheetActions layout="stack">
                  <Button size="big" data-testid="sheet-deny" onClick={() => send('deny')}>{PHONE_WORDS.buttons.deny}</Button>
                  <Button size="big" variant="primary" data-testid="allow-confirm-send" disabled={busy || !online} onClick={() => send('allow')}>{PHONE_WORDS.buttons.allow}</Button>
                  <Button size="big" variant="quiet" data-testid="allow-confirm-later" onClick={() => setSheet(null)}>{APPROVAL_FLOW.copy.decideLater}</Button>
                </SheetActions>
              </>
            ) : (
              <>
                <CardHead><h2 id={`allow-${p.id}`}>{C.confirmTitle}</h2><RiskPill risk={risk} /></CardHead>
                <SheetSub>{title}</SheetSub>
                <CommandWell text={command} fold={false} testId="allow-confirm-command" />
                <RiskReason p={p} risk={risk} />
                <SheetActions layout="stack">
                  <Button size="big" data-testid="allow-confirm-deny" disabled={busy || !online} onClick={() => send('deny')}>{PHONE_WORDS.buttons.deny}</Button>
                  <Button size="big" variant="primary" data-testid="allow-confirm-send" disabled={busy || !online} onClick={() => send(sheet.decision)}>{sheet.decision === 'always' ? A.always : PHONE_WORDS.buttons.allow}</Button>
                  <Button size="big" variant="quiet" data-testid="allow-confirm-later" onClick={() => setSheet(null)}>{APPROVAL_FLOW.copy.decideLater}</Button>
                </SheetActions>
              </>
            )}
        </Sheet>
      ) : null}
    </>
  );
}
