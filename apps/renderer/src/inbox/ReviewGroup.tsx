import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { keysFor } from '#config';
import { useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, StatusGlyph, toast, Tooltip, Truncate } from '../ui';
import { markGood, type ReviewRow, useReview } from '../work/review';
import { Peek, usePeek } from '../work/Peek';
import { useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { GroupHead, ROW_GRID } from './HomeRows';
import { type DoneRow, finishedLine } from './inboxModel';
import { useBackgroundCount } from '../chat/backgroundCount';
import type { Verdict } from '../work/verdicts';

const C = WORK_COLUMN.copy;
const L = HOME_PAGE.copy.list;

/** ticket 1960: the row's one line: what is wrong or asked (else what the answer said), and what still runs behind the chat. */
function Outcome({ sessionId, verdict, said }: { sessionId: string; verdict: Verdict | undefined; said: string | null }) {
  const running = useBackgroundCount(sessionId).running;
  const draft = useReview((s) => s.unsent.includes(sessionId));
  const text = [draft ? C.row.draft : null, verdict?.line, running > 0 ? C.row.running(running) : null, verdict ? null : said].filter(Boolean).join(' \u00b7 ');
  return text ? <Truncate text={text} className={cn('min-w-0 type-meta', verdict?.failed ? 'text-danger-text' : verdict?.first ? 'text-foreground' : 'text-muted-foreground')} data-testid="row-outcome" /> : null;
}

/**
 * ticket 1931: the finished results not yet judged, on the Inbox. Good takes one off the list (with Undo), Mark all takes them all, Go through
 * opens them one after another with the bar above the message box. Resting on a row opens a look at it.
 */
export function ReviewGroup({ rows, verdicts, done, now, activeKey }: { rows: readonly ReviewRow[]; verdicts: ReadonlyMap<string, Verdict>; /** The day's finished results, for the one line each row says. */ done: readonly DoneRow[]; now: number; activeKey: string | null }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const column = useRef<HTMLElement>(null);
  const held = useSidebarHold(column);
  const peek = usePeek();
  const byId = new Map(rows.map((r) => [r.session.id, r]));
  // While the pointer is here a new result joins at the end, so no row moves under the click.
  const order = useStableOrder(rows.map((r) => r.session.id), '', { holding: held });
  const shown = order.flatMap((id) => byId.get(id) ?? []);
  const cleared = (ids: readonly string[]): void => {
    toast({ title: C.clearedToast(ids.length), action: { label: C.undo, onClick: () => { for (const id of ids) void actions.markUnread(id); } } });
  };
  const clear = (): void => {
    const ids = shown.map((r) => r.session.id);
    for (const id of ids) void actions.dismissAttention(id);
    useReview.setState({ held: null, pass: 0, later: [], going: null, walking: false });
    cleared(ids);
  };
  if (rows.length === 0) return <section ref={column} hidden />;
  return (
    <section ref={column} aria-label={C.review} data-testid="inbox-col-review" className="flex min-w-0 flex-col">
      <div className="flex items-center gap-3">
        <GroupHead id="review" label={C.review} count={rows.length} />
        <span className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="quiet" data-testid="work-review-clear" onClick={clear}>{C.clearAll}</Button>
          <Tooltip label={C.walkHelp} keys={keysFor('review.next')}><Button size="sm" variant="secondary" data-testid="work-review-walk" onClick={() => actions.reviewNext()}>{C.walk}</Button></Tooltip>
        </span>
      </div>
      <ul className="flex flex-col">
        {shown.map((r) => {
          const id = r.session.id;
          const name = sessionLabel(r.session);
          const line = done.find((d) => d.session.id === id);
          return (
            <li key={id} data-testid="inbox-review-row" data-session={id} className={cn('relative', activeKey === `d:${id}` && 'row-current')} {...peek.row({ sessionId: id, projectId: r.projectId, kind: 'review', startedAt: r.at })}>
              {/* ticket 1954: under the row and short of its buttons, so a look never covers Done or Open. */}
              <span aria-hidden data-peek-anchor className="absolute bottom-0 right-40 h-px w-px" />
              <div className={cn(ROW_GRID, 'min-h-10 rounded-md px-2 py-1.5 hover:bg-hover')}>
                <StatusGlyph kind="unread" label={C.review} />
                <span className="flex min-w-0 items-center gap-2">
                  <Truncate text={name} className="min-w-0 text-sm text-foreground" data-testid="row-chat" />
                  <Outcome sessionId={id} verdict={verdicts.get(id)} said={line ? finishedLine(line.result) : null} />
                </span>
                <span data-col="project" className="flex min-w-0 type-meta text-muted-foreground"><Truncate text={placeOf(projects[r.projectId]) || HOME_PAGE.copy.noProject} /></span>
                <span data-col="who" />
                <span data-col="time" className="flex justify-end type-meta tabular-nums text-muted-foreground"><time dateTime={new Date(r.at).toISOString()}>{formatAge(Math.max(0, now - r.at))}</time></span>
                <span className="flex items-center justify-end gap-2">
                  <Tooltip label={C.peek.goodHelp}><Button size="sm" variant="secondary" data-testid="work-good" onClick={() => { markGood(actions, id); cleared([id]); }}>{C.peek.good}</Button></Tooltip>
                  <Button size="sm" variant="quiet" data-testid="home-open" onClick={() => actions.reviewOpen(r.projectId, id)}>{L.open}</Button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <Peek peek={peek} />
    </section>
  );
}
