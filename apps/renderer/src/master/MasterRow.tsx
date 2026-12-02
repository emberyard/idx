import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Network, PictureInPicture2 } from 'lucide-react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId, projectLabel } from '../store/selectors';
import { Row, Tooltip } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { RowActions } from '../sidebar/RowActions';
import { preload } from '../host/preload';
import { useCoordinatorRow } from './coordinatorMenu';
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
  const c = useCoordinatorRow({ kind: 'project', projectId });
  if (!on) return null;
  if (c.renaming && masterId !== null) {
    return (
      <div className="flex min-h-row-slim items-center px-1">
        <InlineEdit value={leadName} label="Rename chat" className="w-full" onDone={(title) => { c.setRenaming(false); if (title) void actions.renameSession(masterId, title); requestAnimationFrame(() => c.dots.current?.focus()); }} />
      </div>
    );
  }
  return (
    <Row variant="list" size="sm" title={leadName} leading={<Network aria-hidden />} selected={active} accent={active}
      {...(c.poppedViewId || (counts !== null && counts.open > 0) ? { meta: (
        <span className="inline-flex items-center gap-1.5">
          {c.poppedViewId ? <Tooltip bare label="Open in its own window"><PictureInPicture2 aria-label="Open in its own window" data-popped-mark className="size-icon-status shrink-0 text-sidebar-subtle-foreground" /></Tooltip> : null}
          {counts !== null && counts.open > 0 ? <Tooltip bare label={C.openCount(counts.open)}><span data-master-open={counts.open} aria-description={C.openCount(counts.open)} className="text-xs tabular-nums text-sidebar-subtle-foreground">{C.openCount(counts.open)}</span></Tooltip> : null}
        </span>
      ) } : {})}
      rootProps={{ 'data-menu-open': c.menuOpen || undefined } as never}
      trailing={<RowActions inRow label="Chat actions" menuOpen={c.menuOpen} onMenuOpenChange={c.setMenuOpen} dotsRef={c.dots} entries={() => c.entries(active)} />}
      onClick={() => { if (c.poppedViewId) void preload().views.focus(c.poppedViewId); else void actions.openMaster(projectId); }}
      controlProps={{ className: cn(nested && ROW_NESTED), 'data-master-row': projectId, 'aria-description': C.rowHover(name), ...(c.poppedViewId ? { 'data-popped': '' } : {}), ...c.rowProps, ...(masterId !== null ? { onDoubleClick: () => c.setRenaming(true) } : {}) }} />
  );
}
