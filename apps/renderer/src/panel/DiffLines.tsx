import { cn } from '../lib/cn';
import type { DiffLine } from './diff';

/** Row tints and the number gutter shared by the Diff panel and the transcript's inline Edit/Write diffs. */
export const diffTone = { add: 'bg-diff-add-surface border-l-3 border-diff-add', del: 'bg-diff-del-surface border-l-3 border-diff-del', ctx: 'border-l-3 border-transparent' } as const;
export const diffNum = 'w-10 shrink-0 select-none pr-2 text-right text-well-muted tabular-nums';

/** Unified rows (− / + / context). `numbers`: old and new line numbers in a gutter (off when they are unknown). */
export function UnifiedLines({ lines, numbers = true }: { lines: readonly DiffLine[]; numbers?: boolean }) {
  return (
    <>
      {lines.map((l, i) => (
        <div key={i} data-testid="diff-row" data-kind={l.kind} className={cn('flex', diffTone[l.kind])}>
          {numbers ? <span className={diffNum}>{l.oldNo ?? ''}</span> : null}
          {numbers ? <span className={diffNum}>{l.newNo ?? ''}</span> : null}
          <span className={cn('whitespace-pre-wrap wrap-anywhere', !numbers && 'pl-2')}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</span>
        </div>
      ))}
    </>
  );
}
