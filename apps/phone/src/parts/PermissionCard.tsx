import { useState } from 'react';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { questionsOf, requestDetail } from '../steps';
import { RichText } from './Message';
import { CommandWell, RiskPill, RiskReason, ToolActions, riskFor } from './Approve';

export { RiskPill };

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const W = PHONE_WEB.copy.approval;

type Answer = { decision: PermissionDecision; answers?: Record<string, string | string[]>; message?: string };


/**
 * IDX-624 / IDX-922: a request waiting on the person, answered from the phone. Questions (pick an option or type another answer), a
 * plan (Approve plan / Keep planning), an MCP form (answered on the Mac), or a tool. A tool request shows its whole command, wrapped
 * (never "scroll sideways"), and its risk in words. Allow follows the iPhone app's shared rule (`allowPath`): low risk sends after a
 * 5 s Undo; medium, high and an unrated request open a confirm sheet with the command. High risk has a red edge, a red "Allow anyway"
 * and never offers Always allow. Deny is always one tap. Nothing answers by itself.
 */
export function PermissionCard({ p, sessionId, dock = false }: { p: Permission; sessionId: string; dock?: boolean }) {
  const conn = useConn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const [picks, setPicks] = useState<string[][]>(() => qs.map(() => []));
  const [other, setOther] = useState<string[]>(() => qs.map(() => ''));

  const answer = async (a: Answer) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: a.decision, ...(a.answers ? { answers: a.answers } : {}), ...(a.message ? { message: a.message } : {}) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // IDX-942: never left disabled. An answered card goes away with its permission event; if that event is lost, the buttons work again.
      setBusy(false);
    }
  };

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

  const risk = riskFor(p);
  // The composer well has one job: the command and the answer. The reason stays one tap away.
  if (dock) {
    return (
      <section className={`card card-risk card-${risk} card-dock`} data-risk={risk} data-testid="permission-dock">
        <p className="dock-line">{detail ?? title}</p>
        <ToolActions p={p} sessionId={sessionId} variant="chat" />
        <details className="dock-why">
          <summary>{W.why}</summary>
          <h3>{title}</h3>
          <RiskReason p={p} risk={risk} />
          {risk === 'high' ? <p className="notice">{C.highNote}</p> : null}
        </details>
      </section>
    );
  }

  // IDX-922: a tool request in the thread: the full card, for a request that is not the one in the well.
  return (
    <section className={`card card-risk card-${risk}`} data-risk={risk} data-testid="permission">
      <div className="card-head"><span className="needs-label"><i aria-hidden />{W.needsYou}</span><RiskPill risk={risk} /></div>
      <h3>{title}</h3>
      <RiskReason p={p} risk={risk} />
      {detail ? <CommandWell text={detail} /> : null}
      <ToolActions p={p} sessionId={sessionId} variant="chat" />
      {risk === 'high' ? <p className="notice">{C.highNote}</p> : null}
    </section>
  );
}
