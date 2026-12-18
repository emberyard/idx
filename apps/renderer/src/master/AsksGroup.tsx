import { Inbox } from 'lucide-react';
import { MASTER_ASKS as A } from '@idx/protocol/config-master-memory';
import { useState } from 'react';
import type { AskRow } from '../host/rpc';
import { ageWords } from '@idx/protocol/master-brief';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, Row, EmptyState } from '../ui';
import { useAsks } from './useMaster';

const C = A.copy;

/** One line under an ask: its state, how long ago, how often, and where the item it was handed to stands now. */
export function askLine(r: AskRow, now: number): string {
  const word = r.linked === 'review' ? A.linked.review : r.linked === 'done' ? A.linked.done : null;
  return [C.state[r.state], ageWords(now - r.createdAt), r.repeatCount > 1 ? C.repeat(r.repeatCount) : null, word].filter((x): x is string => !!x).join(' \u00b7 ');
}

function AskItem({ row, projectId }: { row: AskRow; projectId: string }) {
  const actions = useActions();
  const now = useNow(60_000);
  const at = useIdx((s) => (row.jump ? s.sessions[row.jump.chatId]?.projectId : undefined)) ?? row.projectId ?? projectId;
  const go = (): void => {
    const j = row.jump;
    if (!j) return;
    if (j.messageId) void actions.revealMessage({ projectId: at, sessionId: j.chatId, messageId: j.messageId, ts: row.state === 'answered' ? row.updatedAt : row.createdAt });
    else void actions.openChat(at, j.chatId);
  };
  const hover = row.jump?.kind === 'answered' ? C.jumpAnswered : row.jump?.kind === 'handed' ? C.jumpHanded : C.jumpAsked;
  return (
    <li>
      <Row variant="list" size="lg" title={row.text} description={askLine(row, now)} onClick={go}
        controlProps={{ 'data-ask': row.id, 'data-ask-state': row.state, 'aria-description': hover, ...(row.linked ? { 'data-ask-linked': row.linked } : {}) }} />
    </li>
  );
}

/**
 * ticket 1591: "Your asks", above the work rows of a coordinator's Work column. Open and handed asks, oldest first, one line each (age, a repeat count over 1, and the
 * state of the item it went to); a click jumps to where it was handed or answered. Answered ones sit behind "Show answered (N)". Nothing here marks an ask
 * answered: only the coordinator or the person does. Words from `MASTER_ASKS`; renders nothing while there is nothing to show.
 */
export function AsksGroup({ sessionId, projectId, enabled }: { sessionId: string | null; projectId: string; enabled: boolean }) {
  const list = useAsks(sessionId, enabled);
  const [showAnswered, setShowAnswered] = useState(false);
  if (!enabled || list === null || list === 'failed') return null;
  const open = list.rows.filter((r) => r.state === 'open' || r.state === 'handed');
  const answered = list.rows.filter((r) => r.state === 'answered');
  if (open.length === 0 && list.answeredCount === 0) return null;
  return (
    <section data-asks-group aria-label={C.groupTitle} className="mt-2">
      <h3 className="group-label flex items-baseline gap-2 px-2 py-1"><span>{C.groupTitle}</span><span data-asks-count className="text-xs font-normal text-muted-foreground">{open.length}</span></h3>
      {open.length > 0 ? <ul className="flex flex-col">{open.map((r) => <AskItem key={r.id} row={r} projectId={projectId} />)}</ul> : <div data-asks-empty className="px-3"><EmptyState compact icon={Inbox} title={C.empty} /></div>}
      {list.answeredCount > 0 ? (
        <div className={cn('px-2', open.length > 0 ? 'pt-1' : '')}>
          <Button type="button" size="sm" variant="quiet" data-asks-answered-toggle aria-expanded={showAnswered} onClick={() => setShowAnswered((v) => !v)}>
            {showAnswered ? C.hideAnswered : C.showAnswered(list.answeredCount)}
          </Button>
        </div>
      ) : null}
      {showAnswered && answered.length > 0 ? <ul data-asks-answered className="flex flex-col">{answered.map((r) => <AskItem key={r.id} row={r} projectId={projectId} />)}</ul> : null}
    </section>
  );
}
