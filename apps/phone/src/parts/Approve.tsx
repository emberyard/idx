import { useEffect, useRef, useState, type ReactNode } from 'react';
import { allowPath, riskOf, type Risk } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { requestDetail } from '../steps';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const W = PHONE_WEB.copy.approval;
const N = PHONE_WEB.copy.needs;
/** A command longer than this folds to a few lines, with Show the whole command (a sheet always shows all of it). */
const FOLD_CHARS = 240;

/** IDX-922: the risk the phone shows. A Bypass-held request is high: it is held because it can do lasting harm. */
export const riskFor = (p: Permission): Risk => (p.held ? 'high' : riskOf(p));

/** The risk in words on a tinted pill (never colour alone): Low (grey), Medium (amber) or High (red). */
export function RiskPill({ risk }: { risk: Risk }) {
  const text = risk === 'high' ? C.labelHigh : risk === 'medium' ? C.labelMedium : C.labelLow;
  return <span className={`pill pill-${risk}`} data-testid="risk-pill">{text}</span>;
}

/** Why the Mac thinks this is risky: a red block when serious (the iPhone app's look), a quiet line otherwise. */
export function RiskReason({ p, risk }: { p: Permission; risk: Risk }) {
  const text = p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : p.risk?.reason;
  if (!text) return null;
  return <p className={risk === 'high' ? 'risk-line risk-line-high' : 'risk-line'} data-testid={p.held ? 'held' : 'risk-reason'}>{text}</p>;
}

/** "Command" with Copy, the whole command wrapped (never sideways); a long one folds behind Show the whole command. */
export function CommandWell({ text, fold = true, testId = 'command' }: { text: string; fold?: boolean; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), UNITS.secondMs * 2);
    return () => clearTimeout(t);
  }, [copied]);
  const folded = fold && !open && text.length > FOLD_CHARS;
  // One short command is a line. A well is for a script.
  if (!text.includes('\n') && text.length <= 120) {
    return (
      <div className="cmd cmd-line">
        <code className="cmd-inline" data-testid={testId}>{text}</code>
        <button type="button" className="link-btn" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined); }}>{copied ? W.copied : W.copy}</button>
      </div>
    );
  }
  return (
    <div className="cmd">
      <div className="cmd-bar">
        <span className="cmd-label">{W.command}</span>
        <button type="button" className="link-btn" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined); }}>{copied ? W.copied : W.copy}</button>
      </div>
      <pre className={`cmd-text${folded ? ' cmd-folded' : ''}`} data-testid={testId}><code>{text}</code></pre>
      {folded ? <button type="button" className="btn btn-quiet btn-wide" data-testid="command-all" onClick={() => setOpen(true)}>{W.showAll}</button> : null}
    </div>
  );
}

/**
 * Press and hold to allow a serious request (the iPhone app's control): a fill runs across the red button for `PHONE_WEB.holdMs`;
 * letting go early sends nothing. Works with a finger, a mouse, and Space or Enter held down on a keyboard.
 */
export function HoldButton({ label, onDone, disabled, testId }: { label: string; onDone: () => void; disabled?: boolean; testId: string }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setHolding(false); };
  const start = () => {
    if (disabled || timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); onDone(); }, PHONE_WEB.holdMs);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button type="button" className={`btn btn-big btn-hold${holding ? ' is-holding' : ''}`} data-testid={testId} disabled={disabled} aria-describedby={`${testId}-hint`}
      style={{ ['--hold-ms' as string]: `${PHONE_WEB.holdMs}ms` }}
      onPointerDown={(e) => { e.preventDefault(); start(); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}>
      <span className="hold-fill" aria-hidden />
      <span className="hold-label">{holding ? W.holding : label}</span>
    </button>
  );
}

/**
 * The answer buttons of a tool request, shared by the chat card and the Inbox card, by the iPhone app's rule (`allowPath`):
 * low risk sends after a 5 s Undo; medium opens a sheet with the whole command; high shows a red Review instead of Allow, which opens
 * "Read this before you allow it" with a press-and-hold Allow (in the Inbox, Review opens the chat). Deny is always one tap.
 */
export function ToolActions({ p, sessionId, variant, onLater, onReview, note }: { p: Permission; sessionId: string; variant: 'chat' | 'inbox' | 'dock'; onLater?: () => void; onReview?: () => void; note?: ReactNode }) {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: 'medium' | 'high'; decision: PermissionDecision } | null>(null);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setSheet(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const risk = riskFor(p);
  const high = risk === 'high';
  const title = p.title ?? p.displayName ?? p.tool;
  const command = p.description ?? requestDetail(p.input) ?? title;

  const answer = async (decision: PermissionDecision) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // IDX-942: never left disabled. An answered card goes away with its permission event; if that event is lost, the buttons work again.
      setBusy(false);
    }
  };
  const undo = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setArmed(false); };
  const request = (decision: PermissionDecision) => {
    setError(null);
    if (high) { if (variant === 'inbox') onReview?.(); else setSheet({ kind: 'high', decision: 'allow' }); return; }
    if (allowPath(p) === 'undo') {
      undo();
      setArmed(true);
      timer.current = setTimeout(() => { timer.current = null; setArmed(false); void answer(decision); }, PHONE_CHAT_V2.undoMs);
      return;
    }
    setSheet({ kind: 'medium', decision });
  };
  const send = (d: PermissionDecision) => { setSheet(null); void answer(d); };

  return (
    <>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {!online && variant === 'inbox' ? <p className="notice">{N.allowOffline}</p> : null}
      {armed ? (
        <div className="undo" role="status" data-testid="allow-undo">
          <span>{PHONE_V2.copy.undoAllow}</span>
          <button type="button" className="btn btn-small btn-quiet" data-testid="allow-undo-btn" onClick={undo}>{PHONE_V2.copy.undo}</button>
        </div>
      ) : (
        <>
        <div className={`actions${variant === 'inbox' ? ' actions-row' : ''}${variant === 'dock' ? ' actions-pair' : ''}`}>
          {variant === 'inbox' && onLater ? <button type="button" className="btn btn-quiet btn-later" data-testid="later" disabled={busy || !online} onClick={onLater}>{N.later}</button> : null}
          {high ? <button type="button" className="btn btn-primary" data-testid="review" disabled={busy || (!online && variant === 'chat')} onClick={() => request('allow')}>{N.review}</button> : null}
          <button type="button" className="btn" data-testid="deny" disabled={busy || !online} onClick={() => { undo(); void answer('deny'); }}>{C.deny}</button>
          {high ? null : <button type="button" className="btn btn-primary" data-testid="allow" disabled={busy || !online} onClick={() => request('allow')}>{C.allow}</button>}
          {variant === 'chat' && p.allowAlways && !high ? <button type="button" className="btn btn-quiet btn-wide" data-testid="always" disabled={busy || !online} onClick={() => request('always')}>{A.always}</button> : null}
        </div>
        {variant === 'dock' ? (
          <div className="dock-why">
            {note}
            {p.allowAlways && !high ? <button type="button" className="btn btn-quiet" data-testid="always" disabled={busy || !online} onClick={() => request('always')}>{A.always}</button> : null}
          </div>
        ) : null}
        </>
      )}
      {sheet ? (
        <div className="sheet-back" role="presentation" onClick={() => setSheet(null)}>
          <section className={`sheet sheet-confirm${sheet.kind === 'high' ? ' sheet-high' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby={`allow-${p.id}`} data-testid="allow-confirm" onClick={(e) => e.stopPropagation()}>
            {sheet.kind === 'high' ? (
              <>
                <h2 id={`allow-${p.id}`}>{W.seriousTitle}</h2>
                <p className="sheet-sub">{title}</p>
                <p className="risk-line risk-line-high">{p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : p.risk?.reason ?? W.highLine}</p>
                <CommandWell text={command} fold={false} testId="allow-confirm-command" />
                <HoldButton label={W.hold} testId="allow-confirm-send" disabled={busy || !online} onDone={() => send('allow')} />
                <p className="notice notice-center" id="allow-confirm-send-hint">{W.holdHint}</p>
                <button type="button" className="btn btn-big" data-testid="sheet-deny" onClick={() => send('deny')}>{C.deny}</button>
                <button type="button" className="btn btn-big btn-quiet" autoFocus data-testid="allow-confirm-cancel" onClick={() => setSheet(null)}>{C.confirmCancel}</button>
              </>
            ) : (
              <>
                <h2 id={`allow-${p.id}`}>{C.confirmTitle}</h2>
                <p className="sheet-sub">{title}</p>
                <CommandWell text={command} fold={false} testId="allow-confirm-command" />
                <RiskReason p={p} risk={risk} />
                <div className="sheet-actions sheet-actions-stack">
                  <button type="button" className="btn btn-big btn-primary" data-testid="allow-confirm-send" disabled={busy || !online} onClick={() => send(sheet.decision)}>{sheet.decision === 'always' ? A.always : C.allow}</button>
                  <button type="button" className="btn btn-big btn-quiet" autoFocus data-testid="allow-confirm-cancel" onClick={() => setSheet(null)}>{C.confirmCancel}</button>
                </div>
              </>
            )}
          </section>
        </div>
      ) : null}
    </>
  );
}
