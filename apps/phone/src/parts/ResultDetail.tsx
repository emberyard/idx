import { resultTotals } from '@idx/phone-core';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult } from '@idx/protocol/schemas';
import { hrefOf } from '../app';
import { nextAction } from '../v2';
import { Button, ButtonLink, Notice } from '../kit';

const A = PHONE_REMOTE.app;
const R = PHONE_REMOTE.v2.result;

function List({ title, items, testId }: { title: string; items: readonly string[]; testId: string }) {
  if (items.length === 0) return null;
  return (
    <div className="result-block" data-testid={testId}>
      <h3>{title}</h3>
      <ul className="bullets">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

/**
 * IDX-746 P7 (lab screen 7, variant A): the finished answer as a story. What happened, why, what was not done, the checks that ran, the
 * files, and one next action at the bottom. Every sentence is the agent's own (the Mac sorts them by rules, never a model); a section with
 * nothing in it is left out, and the short summary stays when the Mac sent no detail.
 */
export function ResultDetail({ result, loading, repeats = false, hideFiles = false }: { result: ChatResult; loading: boolean; repeats?: boolean; hideFiles?: boolean }) {
  const d = result.detail;
  const next = nextAction(result);
  const worked = result.workedMs !== null ? A.worked(Math.round(result.workedMs / UNITS.secondMs), result.steps ?? 0) : null;
  return (
    <section className="result result-detail" aria-label={A.result} data-testid="result-detail">
      <h2 className="result-head">{A.result}</h2>
      {d ? (
        <>
          {d.happened.length > 0 ? <List title={R.happened} items={d.happened} testId="result-happened" /> : repeats ? null : <p className="result-summary" data-testid="result-summary">{result.spokenSummary ?? A.noSummary}</p>}
          <List title={R.why} items={d.why} testId="result-why" />
          <List title={R.notDone} items={d.notDone} testId="result-notdone" />
          <div className="result-block" data-testid="result-checks">
            <h3>{R.checks}</h3>
            {d.checks.length === 0 && !d.unproven?.length ? <Notice>{R.checksNone}</Notice> : (
              <ul className="checks">
                {d.checks.map((c) => <li key={c.id} className={c.ok ? 'check-ok' : 'check-bad'}><span aria-hidden>{c.ok ? '✓' : '✗'}</span> {c.label} <span className="check-word">{c.ok ? R.checkPassed : R.checkFailed}</span></li>)}
                {(d.unproven ?? []).map((c) => <li key={c.id}><span aria-hidden>–</span> {CALM_SCREEN.copy.checkUnproven(c.label, c.state)}</li>)}
              </ul>
            )}
          </div>
        </>
      ) : (
        <>
          {repeats ? null : <p className="result-summary" data-testid="result-summary">{result.spokenSummary ?? A.noSummary}</p>}
          <Notice>{loading ? R.detailsLoading : R.detailsMissing}</Notice>
        </>
      )}
      {!hideFiles && result.files.count > 0 ? (
        <div className="result-block" data-testid="result-files">
          <h3>{R.files} · {result.files.count} <Notice as="span">+{resultTotals(result.files).add} −{resultTotals(result.files).del}</Notice></h3>
          <ul className="files">{result.files.list.map((f) => <li key={f.path}><code>{f.path}</code> <Notice as="span">+{f.add} −{f.del}</Notice></li>)}</ul>
          {result.files.count > result.files.list.length ? <Notice>{A.filesCount(result.files.count - result.files.list.length)} more on the Mac.</Notice> : null}
        </div>
      ) : null}
      {worked ? <Notice>{worked}</Notice> : null}
      {hideFiles && next.kind === 'review' ? null : (
      <div className="result-next" data-testid="result-next">
        <Notice {...(next.kind === 'failed' ? { className: 'word-danger' } : {})}>{next.kind === 'reply' ? R.nextReply(next.question) : next.kind === 'review' ? R.nextReview : next.kind === 'failed' ? PHONE_WEB.copy.result.nextFailed : R.nextDone}</Notice>
        {!hideFiles && next.kind === 'review' && result.summaryId
          ? <ButtonLink variant="primary" wide data-testid="see-changes" href={hrefOf({ name: 'changes', id: result.sessionId, summaryId: result.summaryId })}>{R.actionReview}</ButtonLink>
          : null}
        {next.kind === 'reply' || next.kind === 'failed' ? <Button variant="primary" wide data-testid="result-reply" onClick={() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus()}>{next.kind === 'failed' ? PHONE_WEB.copy.result.actionFailed : R.actionReply}</Button> : null}
      </div>
      )}
    </section>
  );
}
