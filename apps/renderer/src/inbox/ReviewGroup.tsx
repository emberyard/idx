import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { ChatResult, WorkUpdate } from '@idx/protocol/schemas';
import { WORDS } from '#config';
import { CircleAlert, CircleCheck, CircleDashed } from 'lucide-react';
import { useRef } from 'react';
import { useBackgroundCount } from '../chat/backgroundCount';
import { cn } from '../lib/cn';
import { plainWhen } from '../lib/format';
import { RowMark } from '../sidebar/marks';
import { useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { useActions } from '../store/context';
import { Button, FoldChevron, TextLink, toast, Tooltip } from '../ui';
import { type ReviewRow, useReview } from '../work/review';
import { checkedOf, type Checked, verdictOf } from '../work/verdicts';
import { ReadyRow } from './DoneRow';
import { GroupHead, InboxRow, rowTitle, usePlace } from './InboxRow';

const C = WORK_COLUMN.copy;
const CHECK_ICON = { pass: CircleCheck, fail: CircleAlert, open: CircleDashed, none: null } as const;

/** How the checks of a result ended, as the result block in the chat says it. */
function CheckWord({ c }: { c: Checked }) {
  const Icon = CHECK_ICON[c.state];
  return (
    <Tooltip bare label={c.all}>
      <span data-testid="row-check" data-check={c.state} className={cn('inline-flex h-5 items-center gap-1', c.state === 'fail' ? 'text-danger-text' : 'text-muted-foreground')}>
        {Icon ? <Icon aria-hidden className={cn('size-icon-status shrink-0', c.state === 'pass' && 'text-ok-text')} /> : null}{c.word}
      </span>
    </Tooltip>
  );
}

function ReviewLine({ row, result, now, selected, quiet = false, onPick }: { row: ReviewRow; result: ChatResult | null; now: number; /** Under the line that says these changed nothing. */ quiet?: boolean; selected: boolean; onPick(sessionId: string, key: boolean): void }) {
  const id = row.session.id;
  const name = rowTitle(row.session);
  const place = usePlace(row.projectId);
  const running = useBackgroundCount(id).running;
  const draft = useReview((s) => s.unsent.includes(id));
  const verdict = verdictOf(result);
  const checked = checkedOf(result);
  // ticket 1960, 2035: words left in its box, what it asks or left undone, what still runs behind it: the row is one line, so its hover says them.
  const said = [draft ? WORDS.inbox.draft : null, verdict && !verdict.failed ? verdict.line : null, running > 0 ? C.row.running(running) : null];
  return (
    <li data-testid="inbox-review-row" data-session={id} data-active={selected || undefined}>
      <InboxRow testId="inbox-review-line" sessionId={id} mark={<RowMark kind="unread" label={C.review} />} title={name} after={place} selected={selected} roomy
        hover={[name, place, plainWhen(row.at, now), ...said, result?.spokenSummary].filter(Boolean).join(' · ')} end={checked && !quiet ? <CheckWord c={checked} /> : null} onPick={(key) => onPick(id, key)} />
    </li>
  );
}

/** Takes results off the list as reviewed, with one Undo for all of them. */
export function useMarkReviewed(): (ids: readonly string[]) => void {
  const actions = useActions();
  return (ids) => {
    for (const id of ids) void actions.dismissAttention(id);
    toast({ title: C.clearedToast(ids.length), action: { label: C.undo, onClick: () => { for (const id of ids) void actions.markUnread(id); } } });
  };
}

/** ticket 1931, 2035: the finished results nobody has judged. Picking one opens it beside the list, where E (or Mark reviewed) takes it off. */
export function ReviewGroup({ rows, quiet, quietOpen, onQuiet, ready, results, now, picked, onPick }: { rows: readonly ReviewRow[]; /** Finished chats with nothing to look at: one line until it is pressed. */ quiet: readonly ReviewRow[]; quietOpen: boolean; onQuiet(): void; /** Work items that wait for a look. */ ready: readonly WorkUpdate[]; results: ReadonlyMap<string, ChatResult>; now: number; picked: string | null; onPick(sessionId: string, key: boolean): void }) {
  const mark = useMarkReviewed();
  const column = useRef<HTMLElement>(null);
  const held = useSidebarHold(column);
  const byId = new Map(rows.map((r) => [r.session.id, r]));
  // While the pointer is here a new result joins at the end, so no row moves under the click.
  const order = useStableOrder(rows.map((r) => r.session.id), '', { holding: held });
  const shown = order.flatMap((id) => byId.get(id) ?? []);
  const all = rows.length + quiet.length;
  if (all === 0 && ready.length === 0) return <section ref={column} hidden />;
  return (
    <section ref={column} aria-label={C.review} data-testid="inbox-col-review" className="flex min-w-0 flex-col">
      <GroupHead id="review" label={C.review} count={all + ready.length}>
        {all > 0 ? <Button size="sm" variant="quiet" look="action" data-testid="work-review-clear" onClick={() => mark([...shown, ...quiet].map((r) => r.session.id))}>{C.clearAll}</Button> : null}
      </GroupHead>
      <ul className="flex flex-col">
        {ready.map((u) => <ReadyRow key={`ready:${u.itemId}`} update={u} now={now} selected={u.sessionId !== null && picked === u.sessionId} onPick={onPick} />)}
        {shown.map((r) => <ReviewLine key={r.session.id} row={r} result={results.get(r.session.id) ?? null} now={now} selected={picked === r.session.id} onPick={onPick} />)}
        {quiet.length > 0 ? (
          <li>
            <TextLink tone="inherit" data-testid="inbox-review-quiet" aria-expanded={quietOpen} onClick={onQuiet} className="my-0 flex min-h-7.5 w-full items-center gap-2 rounded-md px-2 type-ui text-muted-foreground no-underline hover:bg-hover">
              <span className="flex w-(--idx-size-icon-status) shrink-0 justify-center"><FoldChevron open={quietOpen} size="sm" /></span>{WORDS.result.quiet(quiet.length)}
            </TextLink>
          </li>
        ) : null}
        {quietOpen ? quiet.map((r) => <ReviewLine key={r.session.id} quiet row={r} result={results.get(r.session.id) ?? null} now={now} selected={picked === r.session.id} onPick={onPick} />) : null}
      </ul>
    </section>
  );
}
