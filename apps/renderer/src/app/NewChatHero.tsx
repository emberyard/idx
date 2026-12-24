import { NoMessagesYet } from '../chat/EmptyThreadTitle';
import { EarlierParts, useHasEarlier } from '../chat/EarlierParts';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import type { Project } from '../host/rpc';
import { NewChatHeading } from '../newchat/NewChatHeading';
import { useChatSessionId } from '../store/chatScope';
import { useIdx } from '../store/context';

/**
 * Title over the centred composer of an empty chat. A quick chat's folder name is generated, so it is never shown.
 * ticket 108: a sandbox project is named like any project, with one line saying what a sandbox is.
 */
export function NewChatHero({ project }: { project: Project | undefined }) {
  const chatId = useChatSessionId();
  const existing = useIdx((s) => chatId !== null && s.sessions[chatId] !== undefined);
  const earlier = useHasEarlier(chatId);
  const width = useReadingWidth();
  // ticket 1178 E1: a draft says what to do and where. ticket 1259: an existing blank chat is not a new chat: no greeting, a quiet line.
  if (!existing) return <NewChatHeading as="h1" />;
  // ticket 1266: a chat that just went on in another agent shows the conversation so far, as it was, above the box: nothing is "new" here.
  if (earlier && chatId) return <div role="log" aria-label="Transcript" data-earlier-hero className={cn('mx-auto flex w-full flex-1 flex-col justify-end gap-transcript px-gutter pb-4 pt-6', width)}><EarlierParts sessionId={chatId} /></div>;
  return <NoMessagesYet />;
}
