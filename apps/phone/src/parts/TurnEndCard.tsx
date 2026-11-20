import { Children, useEffect, useState, type ReactNode } from 'react';
import { fromTheMac, phoneCard, phoneShip, sendFailureAsk, thirdSendAsk, type PhoneShip } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import type { ChatResult } from '@idx/protocol/schemas';
import { hrefOf, useConn } from '../app';
import { markFixSent, usePr, usePrs } from '../ship';
import { usePhone } from '../store';
import { Icon } from './icons';
import { CheckGlyph } from './PrChip';
import { ago } from './ui';
import { Button, ButtonLink, Disclosure, Notice, Sheet, SheetActions } from '../kit';

const C = REVIEW.copy;
const R = PHONE_REMOTE.v2.result;

/** A zero on either side is noise (nothing was added, or nothing was removed). */
function Counts({ add, del }: { add: number; del: number }) {
  if (add === 0 && del === 0) return null;
  return <span className="ship-delta"><span className="add">+{add}</span>{del > 0 ? <> <span className="del">−{del}</span></> : null}</span>;
}

type Step = 'closed' | 'loading' | 'ask' | 'third' | 'sending';

/** One checks line. The Result card's three sentences are not shown beside this card. */
function failing(result: ChatResult, ship: PhoneShip | null): boolean {
  const listed = result.detail?.checks ?? [];
  if (listed.some((c) => !c.ok)) return true;
  return ship?.kind === 'failing';
}

function checksLine(result: ChatResult, ship: PhoneShip | null): string | null {
  if (ship?.text) return null;
  const listed = result.detail?.checks ?? [];
  if (listed.length > 0) {
    const bad = listed.filter((c) => !c.ok);
    if (bad.length === 0) return C.chip.passed;
    return C.chip.failing(bad.length);
  }
  if (ship?.kind === 'failing') return ship.text;
  if (ship?.kind === 'passing') return C.chip.passed;
  return null;
}

/**
 * IDX-1166 (lane F): the turn-end card on the phone, read only. Head and file rows, Review (opens the changes of that turn), the pull request
 * state with its glyph and word, and the one thing a phone may do about it: send the failing checks to the agent (a message). Commit, push, open
 * pull request, revert, accept and undo stay on the Mac and the card says so. Same words as the Mac (`REVIEW.copy`).
 */
export function TurnEndCard({ result, sessionId, working }: { result: ChatResult; sessionId: string; working: boolean }) {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const { pr, checks } = usePr(null, sessionId, false);
  const sentAt = usePrs((s) => s.fixSentAt[sessionId]);
  const card = phoneCard(result);
  const ship = pr ? phoneShip(pr, checks) : null;
  if (!card && !ship) return null;
  const note = fromTheMac(ship);
  const fixing = sentAt !== undefined && (working || Date.now() - sentAt < SHIP_UI.fixTickMs);
  const bad = failing(result, ship);
  const changesHref = card && result.summaryId && result.files.diff ? hrefOf({ name: 'changes', id: result.sessionId, summaryId: result.summaryId }) : null;
  const see = changesHref
    ? (bad
      ? <a className="ship-see" data-testid="see-changes" href={changesHref}>{R.actionReview}</a>
      : <ButtonLink start data-testid="see-changes" href={changesHref}>{R.actionReview}</ButtonLink>)
    : null;
  return (
    <section className="ship-card" data-testid="turn-end-card" data-state={ship ? `pr-${ship.kind}` : card?.large ? 'large' : 'changed'} aria-label={card?.head ?? C.tabLabel}>
      {card ? (
        <>
          <div className="ship-head">
            <h3>{card.head}</h3>
            <span className="ship-counts" data-testid="ship-counts"><span className="add">+{card.add}</span>{card.del > 0 ? <> <span className="del">−{card.del}</span></> : null}</span>
            {card.large ? <span className="ship-large">{C.card.large}</span> : null}
          </div>
          <ul className="ship-files" data-testid="result-files">
            {card.files.map((f) => (
              <li key={f.path}>
                <span className="ship-file"><b>{f.name}</b>{f.dir ? <span className="ship-dir">{f.dir}</span> : null}</span>
                <Counts add={f.add} del={f.del} />
              </li>
            ))}
          </ul>
          {card.more > 0 ? <p className="ship-more" data-testid="ship-more">{card.more} {C.card.moreFiles}</p> : null}
        </>
      ) : null}
      {ship ? (
        <div className="ship-row" data-testid="ship-row" data-kind={ship.kind}>
          {ship.glyph ? <CheckGlyph kind={ship.glyph} /> : null}
          <ShipText kind={ship.kind} text={ship.text} />
          {ship.url ? <a className="ship-open" data-testid="open-pr" href={ship.url} target="_blank" rel="noopener noreferrer">{C.card.openPr}</a> : null}
        </div>
      ) : null}
      {fixing ? <p className="ship-fix" data-testid="fix-sent" role="status">{C.fixSent(sentAt === undefined ? 'now' : Date.now() - sentAt < 10_000 ? 'now' : ago(sentAt))}</p> : null}
      {note ? <p className="ship-mac" data-testid="from-the-mac" role="status"><Icon name="info" />{note}</p> : null}
      {checksLine(result, ship) ? <p className="ship-row" data-testid="checks-line">{checksLine(result, ship)}</p> : null}
      <ShipActions>
        {bad ? <SendFailure sessionId={sessionId} disabled={!online || working} primary /> : null}
        {bad ? <Rerun sessionId={sessionId} disabled={!online || working} /> : null}
        {see}
        {!bad && ship?.canSendFailure ? <SendFailure sessionId={sessionId} disabled={!online || working} primary={false} /> : null}
      </ShipActions>
    </section>
  );
}

/** One action per row. A failing card keeps send and re-run on the card; nothing is tucked under a native disclosure. */
function ShipActions({ children }: { children: ReactNode }) {
  const nodes = Children.toArray(children).filter((n) => n != null);
  if (nodes.length === 0) return null;
  return <div className="ship-actions">{nodes}</div>;
}

/**
 * "Send failure to agent": opens a sheet (Not now on the left, the send on the right) that shows what the agent gets. From the 3rd send for one
 * pull request the Mac asks first ("The agent has tried 3 times on this PR. Send again?", Medium risk) and the same sheet asks again.
 */
function Rerun({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const conn = useConn();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button data-testid="rerun-checks" disabled={disabled} onClick={() => { setError(null); void conn.call('pr.rerunFailed', { sessionId }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); }}>{C.card.rerunFailed}</Button>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
    </>
  );
}

function SendFailure({ sessionId, disabled, primary }: { sessionId: string; disabled: boolean; primary: boolean }) {
  const conn = useConn();
  const [step, setStep] = useState<Step>('closed');
  const [report, setReport] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [third, setThird] = useState<number | null>(null);
  useEffect(() => {
    if (step !== 'loading') return;
    let live = true;
    conn.call('pr.failureReport', { sessionId }).then((r) => { if (live) { setReport(r.text); setStep('ask'); } }, (e: unknown) => { if (live) { setError(e instanceof Error ? e.message : String(e)); setStep('ask'); } });
    return () => { live = false; };
  }, [conn, sessionId, step]);
  const close = () => { setStep('closed'); setError(null); setThird(null); setReport(null); };
  const send = async (confirmThird: boolean) => {
    setStep('sending');
    setError(null);
    try {
      await conn.call('pr.sendFailure', { sessionId, ...(confirmThird ? { confirmThird: true } : {}) });
      markFixSent(sessionId);
      close();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const n = thirdSendAsk(msg);
      if (n !== null) { setThird(n); setStep('third'); return; }
      setError(msg);
      setStep('ask');
    }
  };
  const ask = sendFailureAsk(third ?? 1);
  return (
    <>
      <Button {...(primary ? { variant: 'primary' as const } : {})} data-testid="send-failure" disabled={disabled} onClick={() => setStep('loading')}>{C.card.sendFailure}</Button>
      {step !== 'closed' ? (
        <Sheet variant="tall" asks={false} onClose={close} {...(step === 'third' ? { edge: 'medium' as const } : {})} aria-label={SHIP_UI.sendFixHead} data-testid="send-failure-sheet">
            <h2>{step === 'third' && third !== null ? C.thirdSend(third) : SHIP_UI.sendFixHead}</h2>
            {step === 'third' ? <p className="risk-line risk-line-medium" data-testid="risk-word">{ask.word}</p> : null}
            <p>{SHIP_UI.sendFixWhat}</p>
            {step === 'loading' ? <Notice role="status">{SHIP_UI.loading}</Notice> : null}
            {report ? (
              <Disclosure retain className="fold" summary={C.whatAgentGets}>
                <pre className="ship-report" data-testid="failure-report"><code>{report}</code></pre>
              </Disclosure>
            ) : null}
            {error ? <p className="error-text" role="alert">{error}</p> : null}
            <SheetActions layout="ship">
              <Button data-testid="send-failure-cancel" onClick={close}>{C.notNow}</Button>
              <Button variant="primary" data-testid="send-failure-go" disabled={step === 'loading' || step === 'sending' || report === null}
                onClick={() => void send(step === 'third')}>{C.card.sendFailure}</Button>
            </SheetActions>
        </Sheet>
      ) : null}
    </>
  );
}

/** "PR #894 · 2 checks failing: build, lint": red only on the failing count, the check names and the number stay muted. */
function ShipText({ kind, text }: { kind: string; text: string }) {
  const m = kind === 'failing' ? /^(.*? · )(.*?)(: .*)?$/.exec(text) : null;
  if (!m) return <span className={`ship-text${kind === 'merged' ? ' word-ok' : ''}`}>{text}</span>;
  return <span className="ship-text"><span className="ship-muted">{m[1]}</span><span className="word-danger">{m[2]}</span>{m[3] ? <span className="ship-muted">{m[3]}</span> : null}</span>;
}
