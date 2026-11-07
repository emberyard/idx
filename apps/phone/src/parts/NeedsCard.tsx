import { riskKind, swipeApprovable } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { NeedsYouRow } from '../store';
import { go, hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { requestDetail } from '../steps';
import { RiskPill, ToolActions } from './Approve';
import { when } from './ui';

const A = PHONE_REMOTE.app;
const N = PHONE_WEB.copy.needs;

/**
 * IDX-922: one chat that waits on you, as a card (the iPhone app's Inbox card): who and when with the risk in words, the title, what it
 * asks, the command in a well, and the answer right there. Low and medium risk tool requests get Later · Deny · Allow (the same rules as
 * in the chat: Undo for low, a confirm sheet for medium). High risk shows Review, which opens the chat to read the whole command first.
 * A question says Answer, a plan or a form says Open, and a chat that stopped with an error says Open. Later snoozes until it replies.
 */
export function NeedsCard({ row, now, current = false }: { row: NeedsYouRow; now: number; current?: boolean }) {
  const conn = useConn();
  const p = usePhone((s) => s.waiting[row.session.id]);
  const online = usePhone((s) => s.conn === 'online');
  const failed = row.item.kind === 'error';
  const kind = failed ? null : riskKind(p);
  const open = () => go({ name: 'chat', id: row.session.id });
  const later = () => { void conn.call('snooze.set', { sessionId: row.session.id, wakeAt: null }).catch(() => undefined); };
  const command = p && !p.isQuestion ? p.description ?? requestDetail(p.input) : undefined;
  const ask = failed ? row.item.summary ?? N.open
    : kind === 'question' ? N.question : kind === 'plan' ? N.plan : p?.elicitation ? N.form
      : p ? p.title ?? p.displayName ?? p.tool : row.item.summary ?? N.checking;
  const tone = failed || kind === 'high' ? 'danger' : 'needs';
  const project = row.project && !row.project.quick ? row.project.name : null;
  return (
    <article className={`needs-card needs-${tone}${current ? ' needs-open' : ''}`} data-kind={row.item.kind} data-risk={kind ?? undefined} data-testid="needs-card" aria-current={current ? 'page' : undefined}>
      <div className="needs-top">
        <span className="row-meta">
          {project ? <span className="shrink">{project}</span> : null}
          <span>{when(row.item.since, now)}</span>
        </span>
        {failed ? <span className="pill pill-high">{A.failed}</span>
          : kind === 'low' || kind === 'medium' || kind === 'high' ? <RiskPill risk={kind} />
            : kind === 'question' || kind === 'plan' ? <span className="pill pill-quiet">{PHONE_V2.copy.risk[kind]}</span> : null}
      </div>
      <a className="needs-title" dir="auto" href={hrefOf({ name: 'chat', id: row.session.id })}><span>{row.session.title || GLOSSARY.newChat}</span></a>
      <p className={`needs-ask${tone === 'danger' ? ' word-danger' : ''}`} dir="auto"><i className={`row-dot dot-${tone}`} aria-hidden />{ask}</p>
      {command ? <pre className="cmd-text cmd-compact"><code>{command}</code></pre> : null}
      {p && swipeApprovable(p) ? <ToolActions p={p} sessionId={row.session.id} variant="inbox" onLater={later} />
        : p && kind === 'high' && !p.isQuestion && !p.elicitation ? (
          <>
            <ToolActions p={p} sessionId={row.session.id} variant="inbox" onLater={later} onReview={open} />
            <p className="notice word-danger">{N.seriousHint}</p>
          </>
        ) : (
          <div className="actions actions-row">
            {failed ? null : <button type="button" className="btn btn-quiet btn-later" data-testid="later" disabled={!online} onClick={later}>{N.later}</button>}
            <button type="button" className="btn btn-primary" data-testid="open" onClick={open}>{kind === 'question' ? N.answer : N.open}</button>
          </div>
        )}
    </article>
  );
}
