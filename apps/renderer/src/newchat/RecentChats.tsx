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
export function RecentChats({ bare = false, columns = false, heading = true }: { bare?: boolean; columns?: boolean; /** False where the area around it already names the list. */ heading?: boolean }) {
  const actions = useActions();
  const width = useReadingWidth();
  const typing = useNewChatText((t) => t.text.trim() !== '');
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const recent = useMemo(() => Object.values(sessions)
    .filter((x) => !x.archived && projects[x.projectId] && !projects[x.projectId]!.archived)
    .sort((a, b) => (b.lastActivityAt ?? b.lastEventAt) - (a.lastActivityAt ?? a.lastEventAt))
    .slice(0, columns ? PROJECTS_PAGE.recentMaxWide : PROJECTS_PAGE.recentMax), [sessions, projects, columns]);
  if (typing || recent.length === 0) return null;
  const now = Date.now();
  return (
    <section aria-label={PROJECTS_PAGE.recentHeading} data-recent-chats className={cn('flex min-w-0 flex-col gap-1', !bare && cn('mx-auto w-full px-gutter pt-6', width))}>
      {heading ? <h3 className="group-label px-2">{PROJECTS_PAGE.recentHeading}</h3> : null}
      {/* ticket 1259 (large display): alone under a wide box, the rows run in two columns (newest first, down the left column then the right). */}
      <ul className={cn('flex flex-col', columns && '@3xl:grid @3xl:grid-flow-col @3xl:grid-cols-2 @3xl:gap-x-10')}
        style={columns ? { gridTemplateRows: `repeat(${Math.ceil(recent.length / 2)}, auto)` } : undefined}>
        {recent.map((x) => {
          const title = sessionLabel(x);
          const place = placeOf(projects[x.projectId]);
          const age = formatAge(now - (x.lastActivityAt ?? x.lastEventAt));
          return (
            <li key={x.id}>
              <Row variant="list" size="md" title={title} leading={<MessageSquare aria-hidden />}
                // ticket 1259 round 2: project and age sit in two fixed columns, so they line up row to row; the title gives way first.
                meta={<span className="flex items-center gap-3 text-subtle-foreground"><span data-recent-place className="w-36 truncate text-right">{place}</span><span data-recent-age className="w-8 text-right tabular-nums">{age}</span></span>}
                onClick={() => { void actions.openChat(x.projectId, x.id); }}
                controlProps={{ 'aria-label': PROJECTS_PAGE.recentOpen(title, place, age), 'data-recent-chat': x.id, className: 'min-h-9' }} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
