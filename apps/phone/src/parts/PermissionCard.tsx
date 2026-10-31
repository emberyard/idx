import { useState } from 'react';
import { PERMISSION_ANSWER, PHONE_REMOTE } from '@idx/protocol/config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { questionsOf, requestDetail } from '../steps';
import { RichText } from './Message';

const A = PHONE_REMOTE.app;

type Answer = { decision: PermissionDecision; answers?: Record<string, string | string[]>; message?: string };

/**
 * IDX-624: a request waiting on the person, answered from the phone. Questions (pick an option or type another answer),
 * a plan (Approve plan / Keep planning), an MCP form (answered on the Mac), or a tool (Allow / Deny / Always allow).
 * Buttons are big and spaced; nothing answers by itself.
 */
export function PermissionCard({ p, sessionId }: { p: Permission; sessionId: string }) {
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
      <section className="card" data-testid="permission">
        <h3>{A.answerRequest}</h3>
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
        <h3>{title}</h3>
        {plan ? <div className="plan"><RichText text={plan} /></div> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void answer({ decision: 'allow' })}>{A.approvePlan}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void answer({ decision: 'deny', message: PERMISSION_ANSWER.keepPlanning })}>{A.keepPlanning}</button>
        </div>
      </section>
    );
  }

  return (
    <section className={`card${p.risk?.level === 'serious' ? ' card-serious' : ''}`} data-testid="permission">
      <h3>{title}</h3>
      {detail ? <pre className="detail"><code>{detail}</code></pre> : null}
      {p.held ? <p className="muted" data-testid="held">{BYPASS_HELD.copy.heldLine(p.held.reason)}</p> : p.risk ? <p className="muted">{p.risk.reason}</p> : null}
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <div className="actions">
        <button type="button" className="btn btn-primary" data-testid="allow" disabled={busy} onClick={() => void answer({ decision: 'allow' })}>{A.allow}</button>
        <button type="button" className="btn" data-testid="deny" disabled={busy} onClick={() => void answer({ decision: 'deny' })}>{A.deny}</button>
        {p.allowAlways ? <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void answer({ decision: 'always' })}>{A.always}</button> : null}
      </div>
    </section>
  );
}
