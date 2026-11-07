import { APPROVALS } from '#config';
import type { NoticePart } from '@idx/protocol/schemas';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { cn } from '../lib/cn';
import { FOLD_HEADER, FoldChevron, useFold } from '../ui';

const C = APPROVALS.copy;
const firstLine = (s: string): string => s.split('\n', 1)[0] ?? '';

/**
 * ticket 824: the line after a Bypass chat's request was allowed. It reads without opening anything: who allowed it, how risky it was, why,
 * and the first line of what was asked. Opening it shows the whole command and the rule that judged it. ticket 916: a request that did
 * something risky ("Ran in Bypass: Publish or deploy") also says how to undo it, always visible.
 */
export function ApprovalRow({ part, id, repeat }: { part: NoticePart & { approval: NonNullable<NoticePart['approval']> }; id?: string | undefined; repeat?: number | undefined }) {
  const a = part.approval;
  const more = a.command.includes('\n') || a.command.length > APPROVALS.copy.inlineChars;
  const fold = useFold(id ?? null, false, { disabled: !more });
  const ran = part.bypassRan;
  const Icon = ran ? ShieldAlert : ShieldCheck;
  return (
    <div data-approval-row data-level={a.level} data-bypass-ran={ran ? ran.kinds.join(' ') : undefined} className="text-xs text-muted-foreground">
      <button {...fold.buttonProps} aria-expanded={more ? fold.open : undefined} disabled={!more} title={more ? (fold.open ? C.hideCommand : C.showCommand) : undefined}
        className={cn(FOLD_HEADER, 'min-h-control-xs rounded-md px-1 text-xs enabled:hover:bg-hover enabled:hover:text-foreground')}>
        {more ? <FoldChevron open={fold.open} /> : <span aria-hidden className="size-icon shrink-0" />}
        <Icon aria-hidden className={cn('size-icon-sm shrink-0', ran && 'text-error-foreground')} />
        <span className={cn('shrink-0', ran && 'font-medium text-foreground')}>{part.title}</span>
        {repeat && repeat > 1 ? <span data-approval-repeat className="shrink-0 tabular-nums">× {repeat}</span> : null}
        <span data-approval-level className={cn('shrink-0 rounded-full border px-1.5', a.level === 'safe' ? 'border-border' : a.level === 'caution' ? 'border-warning-border text-warning-foreground' : 'border-error text-error-foreground')}>{C.levelWords[a.level]}</span>
        <span data-approval-reason className="min-w-0 truncate">· {a.reason}</span>
      </button>
      {fold.open ? null : <p data-approval-command className="ml-6 min-w-0 truncate font-mono text-code-inline">{firstLine(a.command)}{a.command.includes('\n') ? C.moreLines(a.command.split('\n').length - 1) : ''}</p>}
      {ran?.undo ? <p data-bypass-undo className="ml-6 min-w-0">{BYPASS_HELD.copy.undoLabel}: {ran.undo}</p> : null}
      {fold.open ? (
        <div {...fold.panelProps} className="mb-1 ml-6">
          {a.ruleId ? <p className="mb-0.5">{C.ruleLabel(a.ruleId)}</p> : null}
          <pre data-approval-full className="whitespace-pre-wrap break-words rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">{a.command}</pre>
        </div>
      ) : null}
    </div>
  );
}
