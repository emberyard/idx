import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { TriangleAlert, Inbox } from 'lucide-react';
import type { SupervisorChat } from '@idx/protocol/supervisor';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDuration, formatUsd } from '../lib/format';
import { useActions, useClient, useIdx } from '../store/context';
import { TextLink, Truncate, EmptyState } from '../ui';
import { Card, Row } from './parts';
import type { SupervisorList } from '../host/rpc';
import { useCatchUp } from '../store/resync';

/**
 * ticket 506, Settings ▸ Diagnostics ▸ Supervisor: the chats the Supervisor flagged right now, each with why (the sentence and the numbers
 * behind it). The rules' switches and thresholds are not shown (ticket 1680): they keep their defaults. The host does the looking; this only reads
 * `supervisor.list` while it is open. A flag never stops or changes a chat.
 */
export function SupervisorCard() {
  const C = SUPERVISOR.copy;
  const client = useClient();
  const [list, setList] = useState<SupervisorList | null>(null);
  const live = useRef(true);
  const read = useCallback(() => { void Promise.resolve().then(() => client.call('supervisor.list', {})).then((l) => { if (live.current && l && Array.isArray(l.chats)) setList(l); }, () => undefined); }, [client]);
  useEffect(() => {
    live.current = true;
    read();
    const t = window.setInterval(read, SUPERVISOR.uiRefreshMs);
    return () => { live.current = false; window.clearInterval(t); };
  }, [client, read]);
  useCatchUp('supervisor-list', read);
  // The host decides (it checks the Labs switch); until it answers nothing is claimed.
  const enabled = list !== null && list.enabled;
  return (
    <div className="flex flex-col gap-3" data-supervisor-card>
      <Card>
        <Row label={C.section} description={C.hint}><span /></Row>
        {list !== null && !enabled ? <p className="px-4 py-2 text-xs text-muted-foreground" data-supervisor-off>{C.off}</p> : null}
        {enabled && list ? <p className="px-4 pt-2 text-xs text-muted-foreground">{C.watching(list.watching)}</p> : null}
        {enabled && list && list.chats.length === 0 ? <div className="px-4" data-supervisor-empty><EmptyState compact icon={Inbox} title={C.empty} /></div> : null}
        {enabled && list && list.chats.length > 0 ? (
          <ul aria-label={C.flagsAria} className="flex flex-col divide-y divide-border">
            {list.chats.map((c) => <FlagRow key={c.sessionId} chat={c} />)}
          </ul>
        ) : null}
      </Card>
    </div>
  );
}

function FlagRow({ chat }: { chat: SupervisorChat }) {
  const C = SUPERVISOR.copy;
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[chat.sessionId]?.projectId);
  const st = chat.stats;
  const facts = [
    st.agentMs !== null && st.waitMs !== null ? `${C.waitingOnAgent} ${formatDuration(st.agentMs)} · ${C.waitingOnYou} ${formatDuration(st.waitMs)}` : null,
    `${C.burn}: ${st.burnUsdPerHour === null ? C.notMeasured : C.burnPerHour(formatUsd(st.burnUsdPerHour))}`,
    st.costUsd !== null && st.budgetUsd !== null ? `${formatUsd(st.costUsd)} / ${formatUsd(st.budgetUsd)}` : null,
  ].filter((x): x is string => x !== null);
  return (
    <li data-supervisor-chat={chat.sessionId} className="flex flex-col gap-1 px-3 py-2">
      <div className="flex items-baseline gap-2">
        <Truncate text={`${chat.projectName} · ${chat.chatName}`} className="text-sm font-medium" />
        {projectId ? <TextLink className="shrink-0" onClick={() => void actions.openChat(projectId, chat.sessionId)}>{C.open}</TextLink> : null}
      </div>
      <ul className="flex flex-col gap-0.5">
        {chat.flags.map((f) => (
          <li key={f.rule} data-supervisor-flag={f.rule} className="text-xs"><span className="font-medium text-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{SUPERVISOR.rules[f.rule].word}</span> <span className="text-muted-foreground">{f.text}</span></li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground" data-supervisor-facts>{facts.join(' · ')}</p>
    </li>
  );
}
