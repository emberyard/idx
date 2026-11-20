import { START_OVER } from '#config';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';

/**
 * ticket 1191 gap B: the one empty-thread line (28/500), the same block on an existing blank chat
 * and on the transcript's own empty status. The 16 px gap to the field is the composer slot's margin.
 * The status variant is a paragraph: the page title is already in the top bar, and a status region must not announce a heading.
 */
export function EmptyThreadTitle({ status = false }: { status?: boolean }) {
  const width = useReadingWidth();
  return (
    <div role={status ? 'status' : undefined} className={cn('mx-auto flex w-full flex-col items-center px-gutter text-center', width)}>
      {status ? <p className="hero-title max-w-full [overflow-wrap:anywhere]">{START_OVER.copy.emptyChatTitle}</p> : <h1 className="hero-title max-w-full [overflow-wrap:anywhere]">{START_OVER.copy.emptyChatTitle}</h1>}
    </div>
  );
}
