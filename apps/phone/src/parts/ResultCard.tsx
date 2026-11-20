import { resultTotals } from '@idx/phone-core';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { ChatResult } from '@idx/protocol/schemas';
import { hrefOf } from '../app';
import { ButtonLink, Notice } from '../kit';

const A = PHONE_REMOTE.app;

/** "3 files · +12 −4", or null when the answer changed nothing. */
export function filesLine(r: Pick<ChatResult, 'files'>): string | null {
  if (r.files.count === 0) return null;
  const totals = resultTotals(r.files);
  return `${A.filesCount(r.files.count)} · +${totals.add} −${totals.del}`;
}

/**
 * IDX-674 P0: the end of a finished answer: its short summary (the same words the native app will read aloud), what it changed and
 * a way into the changes. Quiet on purpose: Needs you is the only loud thing.
 */
/** The result says the same sentence the reply already shows. */
/** Trailing stops do not make a second sentence. "permission allow" and "permission allow." are the same line. */
function sameSentence(s: string): string {
  return s.trim().replace(/[.!?…]+$/u, '').trim();
}

export function resultRepeats(summary: string | null | undefined, reply: string | null | undefined): boolean {
  const a = sameSentence(summary ?? '');
  const b = sameSentence(reply ?? '');
  return a !== '' && a === b;
}

/** `hideFiles`: the turn-end card under it shows the files, the counts and Review (IDX-1166), so this card keeps only the summary and the time. */
export function ResultCard({ result, repeats = false, hideFiles = false }: { result: ChatResult; repeats?: boolean; hideFiles?: boolean }) {
  const files = hideFiles ? null : filesLine(result);
  const worked = result.workedMs !== null ? A.worked(Math.round(result.workedMs / UNITS.secondMs), result.steps ?? 0) : null;
  if (repeats && !files && !worked) return null;
  return (
    <section className="result" aria-label={A.result} data-testid="result-card">
      <h2 className="result-head">{A.result}</h2>
      {repeats ? null : <p className="result-summary" data-testid="result-summary">{result.spokenSummary ?? A.noSummary}</p>}
      {files || worked ? <Notice>{[files, worked].filter(Boolean).join(' · ')}</Notice> : null}
      {!hideFiles && result.files.count > 0 && result.files.diff && result.summaryId
        ? <ButtonLink small start data-testid="see-changes" href={hrefOf({ name: 'changes', id: result.sessionId, summaryId: result.summaryId })}>{A.seeChanges}</ButtonLink>
        : null}
    </section>
  );
}
