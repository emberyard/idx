import { HOME_PAGE } from '@idx/protocol/config-home';
import { WORDS } from '#config';
import type { WorkUpdate } from '@idx/protocol/schemas';
import { memo } from 'react';
import { plainWhen } from '../lib/format';
import { chipWord } from '../ship/model';
import { usePr } from '../ship/usePr';
import { useActions, useIdx } from '../store/context';
import { RowMark } from '../sidebar/marks';
import { Button, type MenuEntry } from '../ui';
import { BARE_BUTTON } from '../ui/cardButton';
import { type DoneRow as DoneModel, finishedLine } from './inboxModel';
import { InboxRow, Joined, RowKind, RowLine, rowTitle, usePlace } from './InboxRow';

const C = HOME_PAGE.copy;

/** A result of today that is reviewed: its name, where it is and the first sentence of its answer. Red only for a failure or a failing check. */
export const DoneRow = memo(function DoneRow({ row, now, selected, onPick }: { row: DoneModel; now: number; selected: boolean; onPick(sessionId: string, key: boolean): void }) {
  const actions = useActions();
  const { result, session } = row;
  const place = usePlace(row.projectId);
  const failed = result.outcome === 'failed';
  const { pr, checks } = usePr(session.id, { ask: false });
  const failing = !failed && pr?.state === 'OPEN' && chipWord(pr, checks).glyph === 'fail' ? WORDS.inbox.checksFail(pr.number) : null;
  const said = finishedLine(result);
  const changes: MenuEntry[] = result.files.count > 0 && result.summaryId ? [{
    kind: 'item', id: 'changes', label: C.review, tooltip: C.files(result.files.count, result.files.add, result.files.del),
    onSelect: () => void actions.openChat(row.projectId, session.id).then(() => actions.openDiff({ sessionId: session.id, messageId: result.summaryId! })),
  }] : [];
  return (
    <li data-testid="inbox-done-row" data-session={session.id} data-outcome={result.outcome} data-active={selected || undefined}>
      <InboxRow testId="home-done-line" sessionId={session.id} title={rowTitle(session)} hover={[rowTitle(session), plainWhen(result.finishedAt, now)].join(' · ')} selected={selected} more own={changes}
        mark={failed ? <RowMark kind="failed" label={WORDS.state.failed} /> : null} onPick={(key) => onPick(session.id, key)}
        answers={<Button size="sm" variant="quiet" className={BARE_BUTTON} data-testid="row-open" onClick={() => void actions.openChat(row.projectId, session.id)}>{C.open}</Button>}>
        <RowLine testId="row-outcome"><Joined parts={[failed ? <RowKind key="f" icon="failed" word={WORDS.state.failed} /> : failing ? <RowKind key="c" icon="failed" word={failing} /> : null, place, failed && said === C.failedLine ? null : said]} /></RowLine>
      </InboxRow>
    </li>
  );
});

/** A work item whose owner chat finished its turn with nothing pending: it never closes the item. */
export const ReadyRow = memo(function ReadyRow({ update, now, selected, onPick }: { update: WorkUpdate; now: number; selected: boolean; onPick(sessionId: string, key: boolean): void }) {
  const place = usePlace(update.projectId ?? null);
  const chat = useIdx((s) => (update.sessionId ? s.sessions[update.sessionId] : undefined));
  const pick = (key: boolean): void => { if (update.sessionId) onPick(update.sessionId, key); };
  return (
    <li data-testid="home-ready-row" data-item={update.itemId} data-session={update.sessionId ?? undefined}>
      <InboxRow testId="home-ready-line" sessionId={update.sessionId ?? update.itemId} mark={<RowMark kind="unread" label={C.list.ready} />} title={chat ? rowTitle(chat) : update.title} selected={selected}
        hover={[chat ? rowTitle(chat) : update.title, plainWhen(update.at, now)].join(' · ')} onPick={pick}
        answers={<Button size="sm" variant="quiet" className={BARE_BUTTON} data-testid="row-open" disabled={!update.sessionId} onClick={() => pick(false)}>{C.open}</Button>}>
        <RowLine testId="row-outcome"><Joined parts={[place, chat ? update.title : null]} /></RowLine>
      </InboxRow>
    </li>
  );
});
