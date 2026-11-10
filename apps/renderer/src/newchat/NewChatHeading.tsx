import { PROJECTS_PAGE } from '#config';
import type { ElementType } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import type { Project } from '../host/rpc';
import { isQuickChat, projectLabel } from '../store/selectors';

/**
 * ticket 1178 (polish E1): the one line over a new chat's box, in the box's own column and left edge, 12 px above the In row or project chip.
 * It names the project when the chat has one ("What should we work on in Billing?"), else "…today?". A quick chat's generated folder name is never shown.
 */
export function NewChatHeading({ project, as: Tag = 'h2' }: { project: Project | undefined; as?: ElementType }) {
  const width = useReadingWidth();
  const name = project && !isQuickChat(project) ? projectLabel(project) : null;
  return (
    <Tag data-testid="new-chat-heading" data-new-chat-heading className={cn('section-title mx-auto w-full text-pretty px-gutter pb-3 [overflow-wrap:anywhere]', width)}>
      {PROJECTS_PAGE.newChatHeading(name)}
    </Tag>
  );
}
