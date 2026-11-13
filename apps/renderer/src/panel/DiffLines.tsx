import { cn } from '../lib/cn';
import type { DiffLine } from './diff';

/** Row wash shared by the Diff panel and the transcript's inline Edit/Write diffs. The sign is its own 13 px gutter (ticket 1191). */
export const diffTone = { add: 'bg-diff-add-surface', del: 'bg-diff-del-surface', ctx: '' } as const;
export const diffNum = 'w-10 shrink-0 select-none pr-2 text-right text-well-muted tabular-nums';
const diffSign = { add: 'text-diff-add', del: 'text-diff-del', ctx: 'text-transparent' } as const;
const diffMark = { add: '+', del: '−', ctx: ' ' } as const;

/** Unified rows (− / + / context). `numbers`: old and new line numbers in a gutter (off when they are unknown). */
export function UnifiedLines({ lines, numbers = true }: { lines: readonly DiffLine[]; numbers?: boolean }) {
  return (
    <>
      {lines.map((l, i) => (
        <div key={i} data-testid="diff-row" data-kind={l.kind} className={cn('flex', diffTone[l.kind])}>
          {numbers ? <span className={diffNum}>{l.oldNo ?? ''}</span> : null}
          {numbers ? <span className={diffNum}>{l.newNo ?? ''}</span> : null}
          <span data-diff-gutter className={cn('w-[1ch] shrink-0 select-none text-center type-code', diffSign[l.kind])}>{diffMark[l.kind]}</span>
          <span className={cn('whitespace-pre-wrap wrap-anywhere', !numbers && 'pl-2')}>{l.text}</span>
        </div>
      ))}
    </>
  );
}
