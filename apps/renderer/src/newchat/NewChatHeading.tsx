import { PROJECTS_PAGE } from '#config';
import type { ElementType } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';

/**
 * ticket 1178 (polish E1): the one line over a new chat's box, centred over the box (28/34 semibold). The intro block's margin is the 24 px gap to the box.
 * It never names the project: the place chip in the message box says where the chat goes.
 */
export function NewChatHeading({ as: Tag = 'h2' }: { as?: ElementType }) {
  const width = useReadingWidth();
  return (
    <Tag data-testid="new-chat-heading" data-new-chat-heading data-flip-deep className={cn('hero-title mx-auto w-full text-balance px-gutter text-center [overflow-wrap:anywhere]', width)}>
      {PROJECTS_PAGE.newChatHeading}
    </Tag>
  );
}
