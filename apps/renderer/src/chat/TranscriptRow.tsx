import { RENDERER } from '#config';
import { memo } from 'react';
import { fileUrl } from '../lib/fileUrl';
import { useNow } from '../lib/useNow';
import { AnswerActions } from './AnswerActions';
import { FilesChangedCard } from './FilesChangedCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { StreamingMarkdown } from './StreamingMarkdown';
import type { TimelineItem } from './timeline';
import { WorkRow } from './WorkRow';

type WorkItem = Extract<TimelineItem, { kind: 'work' }>;

/** Only a running turn ticks ("Working for 12s"); settled rows never re-render on the clock. */
function LiveWorkRow({ item }: { item: WorkItem }) {
  const now = useNow(RENDERER.clockTickMs);
  return <WorkRow item={item} now={now} />;
}

interface RowProps {
  item: TimelineItem;
  sessionId: string;
  /** The newest finished answer keeps its actions visible. */
  latest: boolean;
}

function Row({ item, sessionId, latest }: RowProps) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="flex justify-end">
          <div data-bubble className="flex max-w-bubble-max flex-col gap-2 rounded-2xl bg-message p-3 text-sm">
            {item.images.map((p) => <img key={p} src={fileUrl(p)} alt="Attached screenshot" className="max-h-composer-max rounded-lg" />)}
            <p className="whitespace-pre-wrap">{item.text}</p>
          </div>
        </div>
      );
    case 'work':
      return item.live ? <LiveWorkRow item={item} /> : <WorkRow item={item} now={0} />;
    case 'text':
      return item.answer ? (
        <div className="group/answer stream-in">
          <Markdown text={item.text} />
          <AnswerActions sessionId={sessionId} answer={item.answer} latest={latest} />
        </div>
      ) : (
        <div data-streaming={item.streaming || undefined} className="stream-in">
          {item.streaming ? <StreamingMarkdown text={item.text} /> : <Markdown text={item.text} />}
        </div>
      );
    case 'files':
      return <FilesChangedCard sessionId={sessionId} messageId={item.messageId} files={item.files} diffAvailable={item.diff} />;
  }
}

/** Value equality for the item kinds whose content is plain; work/files rows rely on the timeline's per-turn reuse. */
export function sameRow(a: TimelineItem, b: TimelineItem): boolean {
  if (a === b) return true;
  if (a.kind === 'text' && b.kind === 'text') {
    return a.id === b.id && a.text === b.text && a.streaming === b.streaming
      && a.answer?.markdown === b.answer?.markdown && a.answer?.promptId === b.answer?.promptId;
  }
  if (a.kind === 'user' && b.kind === 'user') return a.id === b.id && a.text === b.text && a.images.join('\n') === b.images.join('\n');
  return false;
}

/** One transcript row. Memoised: while a reply streams only the rows of the live turn re-render. */
export const TranscriptRow = memo(Row, (prev, next) => prev.sessionId === next.sessionId && prev.latest === next.latest && sameRow(prev.item, next.item));
