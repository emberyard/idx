import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { Check, ChevronRight, Minus, PencilLine, X } from 'lucide-react';
import { memo } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { Button, Tooltip, Truncate } from '../ui';
import { fixRequestFor } from './proof';
import { lastSummaryId } from './MeasuredChip';
import { useAnswerResult } from './VerdictRows';

const C = CALM_SCREEN.copy;
const row = 'flex min-h-control-md min-w-0 items-center gap-2 border-t border-separator px-3 first:border-t-0';

/**
 * ticket 1918: the last finished answer proves itself before it speaks: what the app saw (the checks and how each ended, the files), then what the
 * agent says is not done and asks, and after a failed or outdated check a button that writes the fix request in the box (it sends nothing). All from the
 * stored rows by rules (host `session.result`), never a model. No files and no checks: nothing is drawn.
 */
export const AnswerProof = memo(function AnswerProof({ sessionId, itemId }: { sessionId: string; itemId: string }) {
  const actions = useActions();
  const turn = useIdx((s) => lastSummaryId(s.messages[sessionId]));
  const { result } = useAnswerResult(sessionId, turn);
  const detail = result?.detail;
  // Only the answer this result was read from.
  if (!result || !detail || !result.replyId || !itemId.startsWith(`${result.replyId}-`)) return null;
  const { checks, notDone, question } = detail;
  const unproven = detail.unproven ?? [];
  const files = result.files.count > 0 ? result.files : null;
  // Nothing seen (no files, no checks): nothing is added to the reply at all.
  if (checks.length === 0 && unproven.length === 0 && !files) return null;
  const fix = fixRequestFor(detail);
  const said = notDone.length > 0 || question !== null;
  return (
    <div data-answer-proof className="mb-3 flex min-w-0 flex-col gap-1.5">
      <p className="type-caption text-subtle-foreground">{C.saw}</p>
      <div className="overflow-hidden rounded-lg border border-separator bg-card type-meta">
        {checks.map((c) => (
          <div key={c.id} data-check={c.id} data-ok={c.ok} className={row}>
            {c.ok ? <Check aria-hidden className="size-icon-sm shrink-0 text-success-foreground" /> : <X aria-hidden className="size-icon-sm shrink-0 text-danger-text" />}
            <Truncate text={c.label} className="min-w-0 flex-1" />
            <span className="shrink-0 text-subtle-foreground">{c.ok ? C.passed : C.failed}</span>
          </div>
        ))}
        {unproven.map((c) => (
          <div key={c.id} data-check={c.id} data-state={c.state} className={row}>
            {c.state === 'stale' ? <PencilLine aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : <Minus aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
            <Truncate text={C.checkUnproven(c.label, c.state)} lines={2} className="min-w-0 flex-1" />
          </div>
        ))}
        {checks.length === 0 && unproven.length === 0 ? <div data-proof-no-check className={cn(row, 'text-muted-foreground')}><Minus aria-hidden className="size-icon-sm shrink-0" />{C.noCheck}</div> : null}
        {files ? (
          <Button look="text" variant="quiet" size="sm" data-proof-files onClick={() => actions.openPanel('diff')} className={cn(row, 'w-full justify-start rounded-none font-normal text-foreground')}>
            <span>{C.filesChanged(files.count)}</span>
            <span className="tabular-nums text-success-foreground">+{files.add}</span>
            <span className="tabular-nums text-diff-del">{'\u2212'}{files.del}</span>
            <span className="ml-auto flex items-center gap-1 text-subtle-foreground">{C.changes}<ChevronRight aria-hidden className="size-icon-sm" /></span>
          </Button>
        ) : null}
      </div>
      {fix ? (
        <Tooltip label={C.fixHelp}><Button size="sm" variant="secondary" data-testid="answer-fix" onClick={() => actions.mentionInComposer(fix.text)} className="self-start">{fix.button}</Button></Tooltip>
      ) : null}
      <p className="mt-1.5 type-caption text-subtle-foreground">{C.agentSays}</p>
      {said ? (
        <dl data-proof-said className="mb-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {notDone.map((t, i) => (
            <div key={t} className="contents"><dt className="type-meta text-subtle-foreground">{i === 0 ? C.notDone : ''}</dt><dd data-facts-not-done className="min-w-0">{t}</dd></div>
          ))}
          {question ? <div className="contents"><dt className="type-meta text-subtle-foreground">{C.itAsks}</dt><dd className="min-w-0">{question}</dd></div> : null}
        </dl>
      ) : null}
    </div>
  );
});
