import { SUBAGENT_BOARD } from '#config';
import { ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { showInDetails } from '../details/useDetails';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useActions } from '../store/context';
import { LABEL_PAD, LABEL_PAD_NESTED, ROW_NESTED } from '../sidebar/geometry';
import { Row, TextLink } from '../ui';
import { liveRows } from './rows';
import { SubagentLine } from './SubagentLine';
import { useSubagentRows } from './useSubagentRows';
import { showAllAgents } from '../agentruns/agentsMemory';

/**
 * ticket 704: the children of a chat, as a quiet fold under its sidebar row. Absent unless the chat's CLI reported a sub-agent or job that runs
 * now or ended in the last few minutes. Closed until you open it (nothing opens by itself), and it never moves the chat row or changes the list order.
 */
export function SubagentTree({ session, nested }: { session: Session; nested: boolean }) {
  const { rows: all, at, running } = useSubagentRows(session.id);
  const now = useNow(SUBAGENT_BOARD.refreshMs);
  const rows = useMemo(() => liveRows(all, now), [all, now]);
  const [open, setOpen] = useState(false);
  const actions = useActions();
  if (rows.length === 0) return null;
  const shown = rows.slice(0, SUBAGENT_BOARD.treeMaxRows);
  const labelPad = nested ? LABEL_PAD_NESTED : LABEL_PAD;
  const openRow = (ref: (typeof rows)[number]['ref']) => async () => {
    await actions.openChat(session.projectId, session.id);
    if (ref) showInDetails(actions, session.id, ref);
  };
  const summary = SUBAGENT_BOARD.copy.treeSummary(rows.filter((r) => r.kind === 'agent').length, rows.filter((r) => r.kind === 'job').length, running);
  return (
    <div data-sub-tree={session.id} data-updated-at={at} className="flex min-w-0 flex-col overflow-hidden">
      {/* ticket 926: one line, cut with its full text on hover (at 13 px "3 background jobs · 3 running" wrapped under its chevron). */}
      <Row size="sm" title={summary} titleData={{ 'data-sub-count': '' }} leading={<ChevronRight aria-hidden className={cn('transition-quick', open && 'rotate-90')} />}
        onClick={() => setOpen(!open)} controlProps={{ ...(nested ? { className: ROW_NESTED } : {}), 'aria-expanded': open, 'aria-label': open ? SUBAGENT_BOARD.copy.treeToggleHide : SUBAGENT_BOARD.copy.treeToggle }} />
      {open ? (
        <div className="flex flex-col">
          {shown.map((r) => <SubagentLine key={r.key} row={r} session={session} now={now} surface="sidebar" indent={labelPad} onOpen={() => void openRow(r.ref)()} />)}
          {rows.length > shown.length ? (
            <div className={cn(labelPad, 'py-1 pr-2 type-meta')}>
              <TextLink onClick={() => void actions.openChat(session.projectId, session.id).then(() => showAllAgents(actions, session.id))}>{SUBAGENT_BOARD.copy.more(rows.length - shown.length)}</TextLink>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
