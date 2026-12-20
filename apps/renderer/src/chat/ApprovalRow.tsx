import { APPROVALS, STEP_ROWS } from '#config';
import type { NoticePart } from '@idx/protocol/schemas';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { ShieldCheck } from 'lucide-react';
import { Button, FOLD_HEADER, FoldChevron, Tooltip, useFold } from '../ui';
import { commandHint } from './stepResult';

const C = APPROVALS.copy;
const firstLine = (s: string): string => s.split('\n', 1)[0] ?? '';

/**
 * ticket 824: the line after a Bypass chat's request was allowed. It reads without opening anything: who allowed it, how risky it was, why,
 * and the first line of what was asked. Opening it shows the whole command and the rule that judged it. ticket 916: a request that did
 * something risky ("Ran in Bypass: Publish or deploy") also says how to undo it, always visible.
 * ticket 1421 (owner, 25 Nov): a request that ran in Run without asking never waited for anyone, so its row is neutral: the same quiet
 * shield and text as every other row and no risk word ("Serious" with a red shield read as if something was held). Risk words belong
 * only to cards that wait for the person. What is held is unchanged (policy); the reason and the undo line stay.
 */
export function ApprovalRow({ part, id, repeat }: { part: NoticePart & { approval: NonNullable<NoticePart['approval']> }; id?: string | undefined; repeat?: number | undefined }) {
  const a = part.approval;
  const more = a.command.includes('\n') || a.command.length > APPROVALS.copy.inlineChars;
  const ran = part.bypassRan;
  const fold = useFold(id ?? null, false, { disabled: ran === undefined && !more });
  const noCard = part.title === C.bypassAllowed;
  if (ran !== undefined) {
    // ticket 1643 (owner, 3 Dec: "do not poke and annoy the user"): a command that already ran is ONE neutral line, "Ran: <short command> · <kind>",
    // never a warning. ticket 1651: the held-list category is not on that line (it read as if a secret was sent); only the opened note names it, as a possible match. The reason and how to undo it show only when the row is opened. The classifier and what is held are unchanged.
    const labels = ran.kinds.map((k) => (k in BYPASS_HELD.categories ? BYPASS_HELD.categories[k as keyof typeof BYPASS_HELD.categories].label : k)).join(', ');
    const hint = commandHint(a.command);
    return (
      <div data-approval-row data-level={a.level} data-bypass-ran={ran.kinds.join(' ')} className="text-xs text-muted-foreground">
        <Tooltip label={STEP_ROWS.safetyNote(labels, a.reason)} side="bottom" bare>
          <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={fold.open} className="w-full justify-start gap-1.5 text-muted-foreground">
            <FoldChevron open={fold.open} />
            <span data-step-label className="type-meta min-w-0 truncate">{STEP_ROWS.ranLine(hint)}</span>
            {repeat && repeat > 1 ? <span data-approval-repeat className="shrink-0 tabular-nums">× {repeat}</span> : null}
          </Button>
        </Tooltip>
        {fold.open ? (
          <div {...fold.panelProps} className="mb-1 ml-6 flex flex-col gap-0.5">
            <p data-approval-reason data-safety-note className="min-w-0">{STEP_ROWS.safetyNote(labels, a.reason)}</p>
            {ran.undo ? <p data-bypass-undo className="min-w-0">{BYPASS_HELD.copy.undoLabel}: {ran.undo}</p> : null}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div data-approval-row data-level={a.level} className="text-xs text-muted-foreground">
      <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={more ? fold.open : undefined} disabled={!more} className="w-full justify-start gap-1.5 disabled:opacity-100">
        {more ? <FoldChevron open={fold.open} /> : <span aria-hidden className="size-icon shrink-0" />}
        <ShieldCheck aria-hidden className="size-icon-sm shrink-0" />
        <span className="shrink-0">{part.title}</span>
        {repeat && repeat > 1 ? <span data-approval-repeat className="shrink-0 tabular-nums">× {repeat}</span> : null}
        {noCard ? null : <span data-approval-level className="shrink-0">{C.levelWords[a.level]}</span>}
        <span data-approval-reason className="min-w-0 truncate">· {a.reason}</span>
      </Button>
      {fold.open ? null : <p data-approval-command className="ml-6 min-w-0 truncate type-code-inline">{firstLine(a.command)}{a.command.includes('\n') ? C.moreLines(a.command.split('\n').length - 1) : ''}</p>}
      {fold.open ? (
        <div {...fold.panelProps} className="mb-1 ml-6">
          {a.ruleId ? <p className="mb-0.5">{C.ruleLabel(a.ruleId)}</p> : null}
          <pre data-approval-full className="whitespace-pre-wrap break-words rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{a.command}</pre>
        </div>
      ) : null}
    </div>
  );
}
