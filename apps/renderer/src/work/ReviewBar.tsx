import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { keysFor } from '#config';
import { cn } from '../lib/cn';
import { useEffect } from 'react';
import { warmChat } from '../store/chatWarm';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { Button, Kbd, Tooltip } from '../ui';
import { useReadingWidth } from '../lib/readingWidth';
import { lastSummaryId } from '../chat/MeasuredChip';
import { fixRequestFor } from '../chat/proof';
import { useAnswerResult } from '../chat/VerdictRows';
import { nextReview, useReview } from './review';
import { useReviewRows } from './useReviewRows';
import { useWorkColumn } from './columnOn';

const C = WORK_COLUMN.copy.bar;

/**
 * ticket 1903: the chat is the review. One line above the message box while a finished result is in front and others wait: where you are, Later (keep it) and
 * Good, next. A change typed in the box is a normal message; after it is sent the button reads Next. It takes no focus and opens nothing by itself.
 */
export function ReviewBar({ sessionId }: { sessionId: string }) {
  const on = useWorkColumn();
  const held = useReview((s) => s.held?.sessionId === sessionId);
  const pass = useReview((s) => s.pass);
  if (!on || !held) return null;
  return <Bar sessionId={sessionId} pass={pass} />;
}

function Bar({ sessionId, pass }: { sessionId: string; pass: number }) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const width = useReadingWidth();
  const rows = useReviewRows();
  const sent = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const later = useReview((s) => s.later);
  // ticket 1918: after a failed or outdated check the main button writes the fix request in the box; it sends nothing.
  const turn = useIdx((s) => lastSummaryId(s.messages[sessionId]));
  const fix = fixRequestFor(useAnswerResult(sessionId, turn).result?.detail);
  const others = rows.filter((r) => r.session.id !== sessionId);
  const rest = others.length;
  const ahead = others.filter((r) => !later.includes(r.session.id)).length;
  // ticket 1905: the result Good, next opens is read while this one is looked at.
  const next = nextReview(rows, useReview((s) => s.held), later)?.session.id ?? null;
  useEffect(() => { if (next) warmChat(client, store, next); }, [client, store, next]);
  if (rest === 0 && (pass === 0 || sent) && !fix) return null;
  const keys = keysFor('review.next');
  const last = rest === 0;
  return (
    <div className={cn('mx-auto w-full px-gutter pb-2', width)}>
      <div role="group" aria-label={C.label} data-testid="review-bar" data-rest={rest} className="flex min-w-0 items-center gap-1 pl-3">
        <p className="type-meta min-w-0 flex-1 truncate tabular-nums text-muted-foreground">
          {last ? C.last : <><span className="text-foreground">{C.at(pass + 1, pass + 1 + ahead)}</span> {C.toReview}</>}
        </p>
        {last || sent ? null : (
          <Tooltip label={C.laterHelp}><Button size="sm" variant="quiet" data-testid="review-later" onClick={() => actions.reviewNext({ later: true })}>{C.later}</Button></Tooltip>
        )}
        <Tooltip label={last ? C.goodLastHelp : sent ? C.nextHelp : C.goodHelp}>
          <Button size="sm" variant="secondary" data-testid="review-next" onClick={() => actions.reviewNext()}>{last ? C.goodLast : sent ? C.next : C.good}{keys ? <Kbd keys={keys} /> : null}</Button>
        </Tooltip>
        {fix && !sent ? (
          <Tooltip label={CALM_SCREEN.copy.fixHelp}><Button size="sm" variant="primary" data-testid="review-fix" onClick={() => actions.mentionInComposer(fix.text)}>{fix.button}</Button></Tooltip>
        ) : null}
      </div>
    </div>
  );
}
