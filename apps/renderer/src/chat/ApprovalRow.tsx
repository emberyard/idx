import { APPROVALS } from '#config';
import type { NoticePart } from '@idx/protocol/schemas';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { ShieldCheck } from 'lucide-react';
import { Button, FOLD_HEADER, FoldChevron, useFold } from '../ui';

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
  const fold = useFold(id ?? null, false, { disabled: !more });
  const ran = part.bypassRan;
  const noCard = ran !== undefined || part.title === C.bypassAllowed;
  return (
    <div data-approval-row data-level={a.level} data-bypass-ran={ran ? ran.kinds.join(' ') : undefined} className="text-xs text-muted-foreground">
      <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} aria-expanded={more ? fold.open : undefined} disabled={!more} className="w-full justify-start gap-1.5 disabled:opacity-100">
        {more ? <FoldChevron open={fold.open} /> : <span aria-hidden className="size-icon shrink-0" />}
        <ShieldCheck aria-hidden className="size-icon-sm shrink-0" />
        <span className="shrink-0">{part.title}</span>
        {repeat && repeat > 1 ? <span data-approval-repeat className="shrink-0 tabular-nums">× {repeat}</span> : null}
        {noCard ? null : <span data-approval-level className="shrink-0">{C.levelWords[a.level]}</span>}
        <span data-approval-reason className="min-w-0 truncate">· {a.reason}</span>
      </Button>
      {fold.open ? null : <p data-approval-command className="ml-6 min-w-0 truncate type-code-inline">{firstLine(a.command)}{a.command.includes('\n') ? C.moreLines(a.command.split('\n').length - 1) : ''}</p>}
      {ran?.undo ? <p data-bypass-undo className="ml-6 min-w-0">{BYPASS_HELD.copy.undoLabel}: {ran.undo}</p> : null}
      {fold.open ? (
        <div {...fold.panelProps} className="mb-1 ml-6">
          {a.ruleId ? <p className="mb-0.5">{C.ruleLabel(a.ruleId)}</p> : null}
          <pre data-approval-full className="whitespace-pre-wrap break-words rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{a.command}</pre>
        </div>
      ) : null}
    </div>
  );
}
