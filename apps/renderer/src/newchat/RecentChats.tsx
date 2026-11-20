import { PROJECTS_PAGE } from '#config';
import { MessageSquare } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useIdx } from '../store/context';
import { useNewChatText } from '../store/newChatText';
import { placeOf, sessionLabel } from '../store/selectors';
import { Row } from '../ui';

/**
 * ticket 1259 (design v3, New chat): under the box, up to five recent chats (title, then project and age on the right), so the page is
 * useful and not an empty field. It steps aside while the person types: the matching-chat suggestions take that place.
 */
export function RecentChats() {
  const actions = useActions();
  const width = useReadingWidth();
  const typing = useNewChatText((t) => t.text.trim() !== '');
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const recent = useMemo(() => Object.values(sessions)
    .filter((x) => !x.archived && projects[x.projectId] && !projects[x.projectId]!.archived)
    .sort((a, b) => (b.lastActivityAt ?? b.lastEventAt) - (a.lastActivityAt ?? a.lastEventAt))
    .slice(0, PROJECTS_PAGE.recentMax), [sessions, projects]);
  if (typing || recent.length === 0) return null;
  const now = Date.now();
  return (
    <section aria-label={PROJECTS_PAGE.recentHeading} data-recent-chats className={cn('mx-auto flex w-full flex-col gap-1 px-gutter pt-6', width)}>
      <h3 className="group-label px-2">{PROJECTS_PAGE.recentHeading}</h3>
      <ul className="flex flex-col">
        {recent.map((x) => {
          const title = sessionLabel(x);
          const place = placeOf(projects[x.projectId]);
          const age = formatAge(now - (x.lastActivityAt ?? x.lastEventAt));
          return (
            <li key={x.id}>
              <Row variant="list" size="md" title={title} leading={<MessageSquare aria-hidden />}
                meta={<span className="flex items-center gap-2 text-subtle-foreground"><span className="max-w-48 truncate">{place}</span><span aria-hidden>·</span><span>{age}</span></span>}
                onClick={() => { void actions.openChat(x.projectId, x.id); }}
                controlProps={{ 'aria-label': PROJECTS_PAGE.recentOpen(title, place, age), 'data-recent-chat': x.id, className: 'min-h-9' }} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
