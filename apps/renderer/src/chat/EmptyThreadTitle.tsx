import { START_OVER } from '#config';
import { MessageSquare } from 'lucide-react';
import { EmptyState } from '../ui';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useChatSessionId } from '../store/chatScope';
import { useIdx } from '../store/context';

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

/**
 * ticket 1259: an opened chat with no messages yet (a CLI still starting, a chat made elsewhere). The greeting belongs to a new chat only;
 * this chat keeps its header and the message box on the floor, and says so quietly.
 */
export function NoMessagesYet() {
  const width = useReadingWidth();
  // ticket 1266: a chat that just went on in another agent shows the carried exchanges above its box instead: nothing to say here.
  const chatId = useChatSessionId();
  const carried = useIdx((s) => (chatId ? s.carryBySession[chatId] !== undefined : false));
  // ticket 1350: a chat that failed to start shows its failure card with the way out; "No messages yet" above it said nothing more.
  const failed = useIdx((s) => (chatId ? s.sessions[chatId]?.status === 'error' : false));
  if (carried || failed) return <div aria-hidden className="flex-1" />;
  return (
    <div data-no-messages className={cn('mx-auto flex w-full flex-1 flex-col px-gutter', width)}>
      <EmptyState variant="page" icon={MessageSquare} title={START_OVER.copy.noMessagesYet} description={START_OVER.copy.noMessagesHint} testId="no-messages-empty" />
    </div>
  );
}
