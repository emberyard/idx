import { useEffect, useState } from 'react';
import { PERMISSION_ANSWER, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { judgeContextFromWire } from '@idx/protocol/approvals';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { questionsOf, requestDetail } from '../steps';
import { RichText } from './Message';
import { askerOf, requestTitle } from './requestTitle';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { AnsweredNotice, CommandWell, RiskPill, ToolActions, answerUnsent, answeredElsewhere, answerWord, clearAnswerUnsent, riskFor, settleAnswerFailure, shownApproval, useAllowVersion } from './Approve';
import { ago } from './ui';
import type { Answer } from '../unsent';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { Button, Card, CardHead, CardScroll, Input, RiskChip, RowButton } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { useStillReading } from '../stillReading';

export { RiskPill };

const A = PHONE_REMOTE.app;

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
  const version = useAllowVersion();
  void version;
  const missed = answerUnsent(p.id);
  const elsewhere = answeredElsewhere(p.id);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const [picks, setPicks] = useState<string[][]>(() => qs.map(() => []));
  const [other, setOther] = useState<string[]>(() => qs.map(() => ''));
  useStillReading(conn, sessionId, !!p.isQuestion && !elsewhere);

  const answer = async (a: Answer) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: a.decision, ...(a.answers ? { answers: a.answers } : {}), ...(a.message ? { message: a.message } : {}) });
      clearAnswerUnsent(p.id);
    } catch (e) {
      setError(settleAnswerFailure(e, p.id, a));
    } finally {
      // IDX-942: never left disabled. An answered card goes away with its permission event; if that event is lost, the buttons work again.
      setBusy(false);
    }
  };

  const AnswerState = () => (elsewhere ? <AnsweredNotice sessionId={sessionId} requestId={p.id} /> : missed ? <div role="alert" data-testid="answer-unsent"><p className="error-text">{PHONE_WEB.copy.approval.unsentFor(answerWord(missed.decision))}</p><div className="actions actions-row"><Button variant="primary" data-testid="answer-retry" disabled={busy} onClick={() => void answer(missed)}>{PHONE_WEB.copy.approval.unsentRetry}</Button><Button variant="quiet" data-testid="answer-change" disabled={busy} onClick={() => clearAnswerUnsent(p.id)}>{PHONE_WEB.copy.approval.changeAnswer}</Button></div></div> : error ? <p className="error-text" role="alert">{error}</p> : null);
  // Ticket 1818: every hook runs before the first early return, so a request that changes shape while mounted cannot change the hook order.
  const projectPath = usePhone((s) => {
    const projectId = s.sessions[sessionId]?.projectId;
    return s.projects.find((project) => project.id === projectId)?.path ?? null;
  });
  const macName = usePhone((s) => s.macName) ?? PHONE_NATIVE.mac.fallbackName;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const title = requestTitle(p);
  const asker = APPROVAL_CARD.copy.asker(askerOf(usePhone((s) => s.sessions[sessionId])), p.worker);
  // Ticket 1970: the exact command, file or address is shown; the agent's own words about it are only a note above it.
  const exact = requestDetail(p.input);
  const detail = exact ?? p.description;
  const said = exact && p.description && p.description !== exact && p.description !== title ? p.description : null;

  if (p.elicitation) {
    return (
      <Card data-testid="permission">
        <h3>{p.elicitation.serverName}</h3>
        <p>{p.elicitation.message}</p>
        <p className="muted">{A.formOnMac}</p>
      </Card>
    );
  }

  if (qs.length > 0) {
    const complete = qs.every((_, i) => (picks[i]?.length ?? 0) > 0 || (other[i] ?? '').trim() !== '');
    const toggle = (i: number, label: string, multi: boolean) => {
      setPicks((cur) => qs.map((_, j) => {
        const sel = cur[j] ?? [];
        if (j !== i) return sel;
        if (!multi) return [label];
        return sel.includes(label) ? sel.filter((l) => l !== label) : [...sel, label];
      }));
      // Ticket 1818: a single answer is one answer. Picking an option replaces what was typed, so what is shown is what is sent.
      if (!multi) setOther((cur) => qs.map((_, j) => (j === i ? '' : cur[j] ?? '')));
    };
    const submit = () => {
      const answers: Record<string, string | string[]> = {};
      qs.forEach((q, i) => {
        const values = [...(picks[i] ?? []), ...((other[i] ?? '').trim() ? [(other[i] ?? '').trim()] : [])];
        if (values.length > 0) answers[q.question] = q.multiSelect ? values : values[0]!;
      });
      void answer({ decision: 'allow', answers });
    };
    return (
      <Card question data-testid="permission">
        <CardScroll>
          <CardHead className="approval-top" aria-label={A.answerRequest}><p className="approval-kicker">{asker} · <RiskChip risk="quiet">{PHONE_WORDS.risk.question}</RiskChip></p></CardHead>
          <h3 className="approval-title">{title}</h3>
          {qs.map((q, i) => (
            <fieldset key={q.question} className="question">
              <legend>{q.question}</legend>
              <div className="choices">
                {q.options.map((o) => (
                  <RowButton key={o.label} variant="selectable" aria-pressed={(picks[i] ?? []).includes(o.label)} onClick={() => toggle(i, o.label, q.multiSelect)}>
                    <span>{o.label}</span>{o.description ? <small>{o.description}</small> : null}
                  </RowButton>
                ))}
              </div>
              {q.options.filter((o) => o.preview && (picks[i] ?? []).includes(o.label)).map((o) => <pre key={o.label} className="cmd-text" aria-label={APPROVAL_CARD.copy.previewLabel(o.label)}>{o.preview}</pre>)}
              <Input aria-label={A.otherAnswer} placeholder={A.otherAnswer} value={other[i] ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setOther((cur) => qs.map((_, j) => (j === i ? v : cur[j] ?? '')));
                  if (!q.multiSelect && v.trim() !== '') setPicks((cur) => qs.map((_, j) => (j === i ? [] : cur[j] ?? [])));
                }} />
            </fieldset>
          ))}
        </CardScroll>
        {AnswerState()}
        {missed || elsewhere ? null : <div className="actions">
          <Button disabled={busy} onClick={() => void answer({ decision: 'deny' })}>{PHONE_WORDS.buttons.deny}</Button>
          <Button variant="primary" disabled={!complete || busy} onClick={submit}>{PHONE_WORDS.buttons.sendAnswer}</Button>
        </div>}
      </Card>
    );
  }

  if (p.tool === 'ExitPlanMode') {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    return (
      <Card data-testid="permission">
        <CardScroll>
          <CardHead className="approval-top"><p className="approval-kicker">{asker} · <RiskChip risk="quiet">{PHONE_WORDS.risk.plan}</RiskChip></p></CardHead>
        <h3 className="approval-title">{title}</h3>
          {plan ? <div className="plan"><RichText text={plan} /></div> : null}
        </CardScroll>
        {AnswerState()}
        {missed || elsewhere ? null : <div className="actions">
          <Button disabled={busy} onClick={() => void answer({ decision: 'deny', message: PERMISSION_ANSWER.keepPlanning })}>{PHONE_WORDS.buttons.keepPlanning}</Button>
          <Button variant="primary" disabled={busy} onClick={() => void answer({ decision: 'allow' })}>{PHONE_WORDS.buttons.approvePlan}</Button>
        </div>}
      </Card>
    );
  }

  // IDX-922: a tool request, in the iPhone app's layout: "Needs you" and the risk in words, the title, why it is risky (red when
  // serious), the whole command, then the answer buttons (shared with the Inbox card).
  const overlay = p.judgeCwd && p.judgeHome ? judgeContextFromWire(p.judgeCwd, p.judgeHome) : projectPath && p.judgeHome ? judgeContextFromWire(projectPath, p.judgeHome) : null;
  const risk = riskFor(p, overlay);
  // The risk and its sentence come from the real command (the Mac's rating is a floor); a held request says why Bypass held it.
  const reason = p.held ? BYPASS_HELD.copy.heldLine(p.held.reason) : shownApproval(p, overlay).reason;
  const askedAt = p.ts;
  // relTime already says "2 min ago" (and "just now" under a minute): never add a second "ago".
  const asked = ago(askedAt, now);
  return (
    <Card risk={risk} data-testid="permission">
      <CardScroll>
        {/* IDX-1256: the risk in words on top, the ask as the title, then why (the reason, or the Bypass hold). Review N10-92-03. */}
        {/* IDX-1256 (desktop #1140): the small line above the title says who asks and the risk in words. */}
        <CardHead className="approval-top"><p className="approval-kicker">{asker} · <RiskPill risk={risk} /></p></CardHead>
        <h3 className="approval-title" dir="auto">{title}</h3>
        {reason && reason !== title ? <p className="approval-why" dir="auto" data-testid={p.held ? 'held' : 'risk-reason'}>{reason}</p> : null}
        <p className="muted" data-testid="approval-context">{PHONE_WEB.copy.approval.context(asked, macName)}</p>
        {said ? <p className="muted" dir="auto" data-testid="request-note">{said}</p> : null}
        {detail ? <CommandWell text={detail} /> : null}
      </CardScroll>
      <ToolActions p={p} sessionId={sessionId} variant="chat" ctx={overlay} />
    </Card>
  );
}
