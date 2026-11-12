import { PROJECTS_PAGE } from '#config';
import type { ElementType } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import type { Project } from '../host/rpc';
import { isQuickChat, projectLabel } from '../store/selectors';

/**
 * ticket 1178 (polish E1): the one line over a new chat's box, centred over the box (28/34 semibold, R2-16), 48 px from the box counting the In row or project chip under it.
 * It names the project when the chat has one ("What should we work on in Billing?"), else "…today?". A quick chat's generated folder name is never shown.
 */
export function NewChatHeading({ project, as: Tag = 'h2' }: { project: Project | undefined; as?: ElementType }) {
  const width = useReadingWidth();
  const name = project && !isQuickChat(project) ? projectLabel(project) : null;
  return (
    <Tag data-testid="new-chat-heading" data-new-chat-heading className={cn('hero-title mx-auto w-full text-balance px-gutter pb-3 text-center [overflow-wrap:anywhere]', width)}>
      {PROJECTS_PAGE.newChatHeading(name)}
    </Tag>
  );
}
