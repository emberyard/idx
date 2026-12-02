import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Network } from 'lucide-react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId, projectLabel } from '../store/selectors';
import { Row } from '../ui';
import { ROW_NESTED } from '../sidebar/geometry';
import { useMasterId, useMasterOn, useWorkCounts } from './useMaster';

const C = MASTER_CHAT.master.copy;

/**
 * ticket 1587 slice 2: the pinned "Master" row, first under each open project. It is not a fold and not a chat of the project's list (it does not count
 * toward the list cap). Its quiet "N open" is the host's `work.counts`, the one count. Clicking opens the project's master chat, or a draft when
 * there is none yet: nothing is created until the first send. Rendered only while Labs `master.chat` is On.
 */
export function MasterRow({ projectId, nested }: { projectId: string; nested: boolean }) {
  const on = useMasterOn();
  const actions = useActions();
  const masterId = useMasterId(projectId);
  const counts = useWorkCounts(projectId, on, true);
  const leadName = useIdx((s) => (masterId !== null ? s.sessions[masterId]?.masterName : undefined) ?? C.rowLabel); // ticket 1587 (rename): the person's own name, else Team Lead
  const name = useIdx((s) => { const p = s.projects[projectId]; return p ? projectLabel(p) : ''; });
  const active = useIdx((s) => s.activeProjectId === projectId && s.view === 'chat' && (masterId !== null ? selectActiveSessionId(s) === masterId : s.masterPending?.projectId === projectId && selectActiveSessionId(s) === null));
  if (!on) return null;
  return (
    <Row variant="list" size="sm" title={leadName} leading={<Network aria-hidden />} selected={active} accent={active}
      {...(counts !== null && counts.open > 0 ? { meta: <span data-master-open={counts.open} title={C.openCount(counts.open)} className="text-xs tabular-nums text-sidebar-subtle-foreground">{C.openCount(counts.open)}</span> } : {})}
      onClick={() => void actions.openMaster(projectId)}
      controlProps={{ className: cn(nested && ROW_NESTED), 'data-master-row': projectId, 'aria-description': C.rowHover(name) }} />
  );
}
