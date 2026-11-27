import { DECISION_RECORD } from '@idx/protocol/config-approval-card';
import { whoLine } from '@idx/protocol/decision-record';
import type { NoticePart } from '@idx/protocol/schemas';
import { Check, CircleCheck, CircleMinus } from 'lucide-react';
import { Button, FoldChevron, useFold } from '../ui';
import { cn } from '../lib/cn';
import { resetLabel } from './AgentActivity';
import { AwayChange } from './AwayChoiceRow';
import { LazyMarkdown as Markdown } from './LazyMarkdown';

const C = DECISION_RECORD.copy;
type WithDecision = NoticePart & { decision: NonNullable<NoticePart['decision']> };

const GOOD = new Set(['answered', 'away', 'allowed', 'always', 'approved']);

/**
 * IDX-1546: the one calm row every question, plan, form and approval leaves in the thread, for every outcome (answered, skipped, closed, allowed,
 * denied, answered for the person while away). The title says what happened; the fold opens to what was asked, what was on offer, what was
 * chosen, the person's note, and who decided and when. Reads only the stored record; every word is in `DECISION_RECORD`.
 */
export function DecisionRow({ part, id, sessionId }: { part: WithDecision; id?: string | undefined; sessionId: string }) {
  const d = part.decision;
  const fold = useFold(id ?? null, false);
  const Icon = GOOD.has(d.outcome) ? CircleCheck : CircleMinus;
  return (
    <div data-decision-row data-decision-kind={d.kind} data-decision-outcome={d.outcome} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={fold.open} className="min-w-0 max-w-full justify-start gap-1.5">
          <FoldChevron open={fold.open} />
          <Icon aria-hidden className="size-icon-sm shrink-0" />
          <span data-decision-title className="min-w-0 truncate">{part.title}</span>
        </Button>
        {part.awayChoice ? <AwayChange sessionId={sessionId} chose={part.awayChoice.chose} /> : null}
      </div>
      {fold.open ? (
        <div {...fold.panelProps} data-decision-body className="mb-1 ml-6 mt-1 flex min-w-0 flex-col gap-2 text-foreground">
          <p data-decision-who className="text-muted-foreground">{whoLine(d, resetLabel(d.at))}</p>
          {d.questions && d.questions.length > 0 ? d.questions.map((q, qi) => (
            <div key={qi} data-decision-question className="flex min-w-0 flex-col gap-1">
              <p className="text-muted-foreground">{C.sectionQuestion}</p>
              <p className="whitespace-pre-line text-sm">{q.question}</p>
              <p className="text-muted-foreground">{C.sectionOptions}</p>
              {q.options.length === 0 ? <p className="text-muted-foreground">{C.noOptions}</p> : (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {q.options.map((o, oi) => (
                    <li key={oi} data-decision-option data-chosen={o.chosen || undefined} className="flex min-w-0 items-start gap-1.5">
                      {o.chosen ? <><Check aria-hidden className="mt-0.5 size-icon-sm shrink-0" /><span className="sr-only">{C.chosen}: </span></> : <span aria-hidden className="size-icon-sm shrink-0" />}
                      <span className={cn('min-w-0', o.chosen ? 'font-medium' : 'text-muted-foreground')}>
                        {o.label}{o.description ? <span className="font-normal text-muted-foreground"> · {o.description}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {q.other ? <p data-decision-other className="text-sm"><span className="text-muted-foreground">{C.otherAnswer}: </span>{q.other}</p> : null}
            </div>
          )) : d.kind === 'plan' ? (
            <div data-decision-plan className="min-w-0"><p className="text-muted-foreground">{C.sectionPlan}</p><Markdown text={d.asked} /></div>
          ) : d.asked ? (
            <div data-decision-asked className="min-w-0">
              <p className="text-muted-foreground">{d.kind === 'form' ? C.sectionForm : C.sectionAsked}</p>
              <pre className="whitespace-pre-wrap break-words rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{d.asked}</pre>
            </div>
          ) : null}
          {d.note ? <div data-decision-note><p className="text-muted-foreground">{C.sectionNote}</p><p className="whitespace-pre-line text-sm">{d.note}</p></div> : null}
        </div>
      ) : null}
    </div>
  );
}
