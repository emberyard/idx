import { PROJECTS_PAGE } from '#config';
import type { ElementType, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';

/**
 * ticket 1178 (polish E1): the one line over a new chat's box, centred over the box (28/34 semibold). The intro block's margin is the 24 px gap to the box.
 * It never names the project: the place chip in the message box says where the chat goes.
 */
export function NewChatHeading({ as: Tag = 'h2', end }: { as?: ElementType; /** What stands at the right end of its line (ticket 1899: Chat | Terminal). */ end?: ReactNode }) {
  const width = useReadingWidth();
  const title = (
    <Tag data-testid="new-chat-heading" data-new-chat-heading data-flip-deep className={cn('hero-title mx-auto w-full text-balance px-gutter text-center [overflow-wrap:anywhere]', end ? 'min-w-0 flex-1' : width)}>
      {PROJECTS_PAGE.newChatHeading}
    </Tag>
  );
  return end ? <div data-flip-deep className={cn('mx-auto flex w-full items-end pe-gutter', width)}>{title}{end}</div> : title;
}
