import { LONG_REPLY } from '#config';
import { cn } from '../lib/cn';
import { FOLD_HEADER, FoldChevron, useFold } from '../ui';
import { LazyMarkdown as Markdown } from './LazyMarkdown';

/** ticket 739: the opening block of a long reply, then one line that opens the rest (remembered per chat like every fold). */
export function LongReplyFold({ id, head, rest, lines }: { id: string; head: string; rest: string; lines: number }) {
  const fold = useFold(id, false);
  return (
    <>
      <Markdown text={head} />
      <div data-long-reply={fold.open ? 'open' : 'folded'}>
        <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'h-control-sm text-muted-foreground hover:text-foreground')}>
          <FoldChevron open={fold.open} />
          <span className="min-w-0 truncate">{fold.open ? LONG_REPLY.less : LONG_REPLY.label(lines)}</span>
        </button>
        {fold.open ? <div {...fold.panelProps}><Markdown text={rest} /></div> : null}
      </div>
    </>
  );
}

