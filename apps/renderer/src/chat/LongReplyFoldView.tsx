import { CODE_FOLD, LONG_REPLY } from '#config';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { usePrefs } from '../theme/prefs';
import { FOLD_HEADER, FoldChevron, useFold } from '../ui';
import { CodeFoldMinContext } from './codeFold';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { splitLongReply, type LongReplySplit } from './longReply';

/**
 * ticket 940: a reply written for the person (the turn's answer, a background helper's reply). With Settings ▸ General ▸ Show long answers
 * in full on (the default) all of it shows, tables and code included; only a very large one folds. Off: the old compact fold.
 */
export function ReplyBody({ id, text }: { id: string; text: string }) {
  const full = usePrefs((p) => p.showLongAnswersInFull);
  const split = useMemo(() => splitLongReply(text, full ? 'full' : 'compact'), [text, full]);
  return (
    <CodeFoldMinContext.Provider value={full ? CODE_FOLD.answerMinLines : CODE_FOLD.minLines}>
      {split ? <LongReplyFold id={id} split={split} /> : <Markdown text={text} />}
    </CodeFoldMinContext.Provider>
  );
}

/**
 * ticket 739: the opening block of a long reply, then one line that opens the rest (remembered per chat like every fold).
 * ticket 940: the closed line says what it holds ("Show all · 452 more lines · Part 4, Part 5 and 6 more sections"), never a bare count.
 */
export function LongReplyFold({ id, split }: { id: string; split: LongReplySplit }) {
  const fold = useFold(id, false);
  const shown = split.sections.slice(0, LONG_REPLY.previewSections);
  const holds = shown.length > 0 ? LONG_REPLY.holds(shown, split.sections.length - shown.length) : null;
  return (
    <>
      <Markdown text={split.head} />
      <div data-long-reply={fold.open ? 'open' : 'folded'} className="mt-2">
        <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'h-control-sm rounded-md px-1 text-muted-foreground hover:bg-hover hover:text-foreground')}>
          <FoldChevron open={fold.open} />
          <span className="shrink-0">{fold.open ? LONG_REPLY.less : LONG_REPLY.label(split.restLines)}</span>
          {!fold.open && holds ? <span data-long-reply-holds className="min-w-0 truncate opacity-80">· {holds}</span> : null}
        </button>
        {fold.open ? <div {...fold.panelProps}><Markdown text={split.rest} /></div> : null}
      </div>
    </>
  );
}
