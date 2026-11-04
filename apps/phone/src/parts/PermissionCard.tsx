import { useEffect, useRef, useState } from 'react';
import { allowPath, riskOf, type Risk } from '@idx/phone-core';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { questionsOf, requestDetail } from '../steps';
import { RichText } from './Message';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const W = PHONE_WEB.copy.approval;
/** A command longer than this folds to a few lines on the card, with Show the whole command (the confirm sheet always shows all of it). */
const FOLD_CHARS = 240;

type Answer = { decision: PermissionDecision; answers?: Record<string, string | string[]>; message?: string };

/** The risk in words on a tinted pill (never colour alone): Low, Medium (amber) or High (red). */
export function RiskPill({ risk }: { risk: Risk }) {
  const text = risk === 'high' ? C.labelHigh : risk === 'medium' ? C.labelMedium : C.labelLow;
  return <span className={`pill pill-${risk}`} data-testid="risk-pill">{text}</span>;
}

/**
 * IDX-624 / IDX-922: a request waiting on the person, answered from the phone. Questions (pick an option or type another answer), a
 * plan (Approve plan / Keep planning), an MCP form (answered on the Mac), or a tool. A tool request shows its whole command, wrapped
 * (never "scroll sideways"), and its risk in words. Allow follows the iPhone app's shared rule (`allowPath`): low risk sends after a
 * 5 s Undo; medium, high and an unrated request open a confirm sheet with the command. High risk has a red edge, a red "Allow anyway"
 * and never offers Always allow. Deny is always one tap. Nothing answers by itself.
 */
export function PermissionCard({ p, sessionId }: { p: Permission; sessionId: string }) {
  const conn = useConn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const [picks, setPicks] = useState<string[][]>(() => qs.map(() => []));
  const [other, setOther] = useState<string[]>(() => qs.map(() => ''));
  const [confirm, setConfirm] = useState<PermissionDecision | null>(null);
  const [armed, setArmed] = useState<PermissionDecision | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const answer = async (a: Answer) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: a.decision, ...(a.answers ? { answers: a.answers } : {}), ...(a.message ? { message: a.message } : {}) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const undo = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setArmed(null); };

  const title = p.title ?? p.displayName ?? p.tool;
  const detail = p.description ?? requestDetail(p.input);

  if (p.elicitation) {
    return (
      <section className="card" data-testid="permission">
        <h3>{p.elicitation.serverName}</h3>
        <p>{p.elicitation.message}</p>
        <p className="muted">{A.formOnMac}</p>
      </section>
    );
  }

  if (qs.length > 0) {
    const complete = qs.every((_, i) => (picks[i]?.length ?? 0) > 0 || (other[i] ?? '').trim() !== '');
    const toggle = (i: number, label: string, multi: boolean) => setPicks((cur) => cur.map((sel, j) => {
      if (j !== i) return sel;
      if (!multi) return [label];
      return sel.includes(label) ? sel.filter((l) => l !== label) : [...sel, label];
    }));
    const submit = () => {
      const answers: Record<string, string | string[]> = {};
      qs.forEach((q, i) => {
        const values = [...(picks[i] ?? []), ...((other[i] ?? '').trim() ? [(other[i] ?? '').trim()] : [])];
        if (values.length > 0) answers[q.question] = q.multiSelect ? values : values[0]!;
      });
      void answer({ decision: 'allow', answers });
    };
    return (
      <section className="card card-question" data-testid="permission">
        <div className="card-head"><h3>{A.answerRequest}</h3><span className="pill pill-quiet">{C.labelQuestion}</span></div>
        {qs.map((q, i) => (
          <fieldset key={q.question} className="question">
            <legend>{q.question}</legend>
            <div className="choices">
              {q.options.map((o) => (
                <button key={o.label} type="button" aria-pressed={(picks[i] ?? []).includes(o.label)} className="choice" onClick={() => toggle(i, o.label, q.multiSelect)}>
                  <span>{o.label}</span>{o.description ? <small>{o.description}</small> : null}
                </button>
              ))}
            </div>
            <input className="field" aria-label={A.otherAnswer} placeholder={A.otherAnswer} value={other[i] ?? ''}
              onChange={(e) => { const v = e.target.value; setOther((cur) => cur.map((x, j) => (j === i ? v : x))); }} />
          </fieldset>
        ))}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!complete || busy} onClick={submit}>{A.sendAnswer}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void answer({ decision: 'deny' })}>{A.deny}</button>
        </div>
      </section>
    );
  }

  if (p.tool === 'ExitPlanMode') {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    return (
      <section className="card" data-testid="permission">
        <div className="card-head"><h3>{title}</h3><span className="pill pill-quiet">{PHONE_V2.copy.risk.plan}</span></div>
        {plan ? <div className="plan"><RichText text={plan} /></div> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void answer({ decision: 'allow' })}>{A.approvePlan}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void answer({ decision: 'deny', message: PERMISSION_ANSWER.keepPlanning })}>{A.keepPlanning}</button>
        </div>
      </section>
    );
  }

  // A Bypass-held request is treated as high: it is held because it can do lasting harm.
  const risk: Risk = p.held ? 'high' : riskOf(p);
  const high = risk === 'high';
  const command = detail ?? title;
  const folds = (detail?.length ?? 0) > FOLD_CHARS;
  const request = (decision: PermissionDecision) => {
    setError(null);
    if (allowPath(p) === 'undo' && !p.held) {
      undo();
      setArmed(decision);
      timer.current = setTimeout(() => { timer.current = null; setArmed(null); void answer({ decision }); }, PHONE_CHAT_V2.undoMs);
      return;
    }
    setConfirm(decision);
  };
  return (
    <section className={`card card-risk card-${risk}`} data-risk={risk} data-testid="permission">
      <div className="card-head"><h3>{title}</h3><RiskPill risk={risk} /></div>
      {detail ? (
        <div className="cmd">
          <span className="cmd-label">{W.runs}</span>
          <pre className={`cmd-text${folds && !open ? ' cmd-folded' : ''}`} data-testid="command"><code>{detail}</code></pre>
          {folds && !open ? <button type="button" className="btn btn-quiet btn-wide" data-testid="command-all" onClick={() => setOpen(true)}>{W.showAll}</button> : null}
        </div>
      ) : null}
      {p.held ? <p className="risk-line risk-line-high" data-testid="held">{BYPASS_HELD.copy.heldLine(p.held.reason)}</p>
        : p.risk ? <p className={`risk-line${high ? ' risk-line-high' : ''}`} data-testid="risk-reason">{p.risk.reason}</p> : null}
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {armed ? (
        <div className="undo" role="status" data-testid="allow-undo">
          <span>{PHONE_V2.copy.undoAllow}</span>
          <button type="button" className="btn btn-small btn-quiet" data-testid="allow-undo-btn" onClick={undo}>{PHONE_V2.copy.undo}</button>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className={`btn ${high ? 'btn-danger-soft' : 'btn-primary'}`} data-testid="allow" disabled={busy} onClick={() => request('allow')}>{C.allow}</button>
          {/* High risk: the safe answer is the filled one. */}
          <button type="button" className={`btn${high ? ' btn-primary' : ''}`} data-testid="deny" disabled={busy} onClick={() => { undo(); void answer({ decision: 'deny' }); }}>{C.deny}</button>
          {p.allowAlways && !high ? <button type="button" className="btn btn-quiet btn-wide" data-testid="always" disabled={busy} onClick={() => request('always')}>{A.always}</button> : null}
        </div>
      )}
      {high ? <p className="notice">{C.highNote}</p> : null}
      {confirm ? (
        <div className="sheet-back" role="presentation" onClick={() => setConfirm(null)}>
          <section className={`sheet sheet-confirm${high ? ' sheet-high' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby={`allow-${p.id}`} data-testid="allow-confirm" onClick={(e) => e.stopPropagation()}>
            <div className="card-head"><h2 id={`allow-${p.id}`}>{C.confirmTitle}</h2><RiskPill risk={risk} /></div>
            <p className="sheet-sub">{title}</p>
            <pre className="cmd-text cmd-sheet" data-testid="allow-confirm-command"><code>{command}</code></pre>
            {high ? <p className="risk-line risk-line-high">{p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : p.risk?.reason ?? W.highLine}</p> : p.risk ? <p className="risk-line">{p.risk.reason}</p> : null}
            <div className="sheet-actions sheet-actions-stack">
              <button type="button" className={`btn btn-big ${high ? 'btn-danger-soft' : 'btn-primary'}`} data-testid="allow-confirm-send" disabled={busy}
                onClick={() => { const d = confirm; setConfirm(null); void answer({ decision: d }); }}>{high ? W.highConfirm : confirm === 'always' ? A.always : C.allow}</button>
              <button type="button" className="btn btn-big" autoFocus data-testid="allow-confirm-cancel" onClick={() => setConfirm(null)}>{C.confirmCancel}</button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
