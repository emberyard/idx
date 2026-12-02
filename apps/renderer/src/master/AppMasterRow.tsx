import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Network, PictureInPicture2 } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Row, Tooltip } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { RowActions } from '../sidebar/RowActions';
import { preload } from '../host/preload';
import { useCoordinatorRow } from './coordinatorMenu';
import { appMasterIdOf } from './masterId';
import { useMasterOn, useWorkCountsAll } from './useMaster';

const C = MASTER_CHAT.appMaster.row;

/**
 * ticket 1563: the pinned CEO row under Search, only while Labs `master.chat` is On. It cannot be hidden. Click opens the app-level master (nothing is
 * created until the first send: with none yet it opens Home, where its box is). The quiet count is the host's `work.counts` over every project (the one count function).
 */
export function AppMasterRow() {
  const on = useMasterOn();
  const actions = useActions();
  const counts = useWorkCountsAll(on);
  const label = useIdx((s) => { const id = appMasterIdOf(s.sessions); return (id !== null ? s.sessions[id]?.masterName : undefined) ?? C.label; }); // ticket 1587 (rename): the person's own name, else CEO
  const active = useIdx((s) => { const id = appMasterIdOf(s.sessions); return id !== null && s.view === 'chat' && selectActiveSessionId(s) === id; });
  const c = useCoordinatorRow({ kind: 'app' });
  const ceoId = useIdx((s) => appMasterIdOf(s.sessions));
  if (!on) return null;
  if (c.renaming && ceoId !== null) {
    return (
      <div className="flex min-h-row-slim items-center px-1">
        <InlineEdit value={label} label="Rename chat" className="w-full" onDone={(title) => { c.setRenaming(false); if (title) void actions.renameSession(ceoId, title); requestAnimationFrame(() => c.dots.current?.focus()); }} />
      </div>
    );
  }
  const n = counts?.open ?? 0;
  return (
    <Row variant="list" size="md" title={label} leading={<Network aria-hidden />} selected={active} accent={active}
      rootProps={{ 'data-menu-open': c.menuOpen || undefined } as never}
      trailing={<RowActions inRow label="Chat actions" menuOpen={c.menuOpen} onMenuOpenChange={c.setMenuOpen} dotsRef={c.dots} entries={() => c.entries(active)} />}
      meta={<span className="inline-flex items-center gap-1.5 text-xs text-sidebar-subtle-foreground">{c.poppedViewId ? <Tooltip bare label="Open in its own window"><PictureInPicture2 aria-label="Open in its own window" data-popped-mark className="size-icon-status shrink-0" /></Tooltip> : null}{n > 0 ? <Tooltip bare label={MASTER_CHAT.master.copy.openCount(n)}><span data-master-open={n} aria-description={MASTER_CHAT.master.copy.openCount(n)} className="tabular-nums">{MASTER_CHAT.master.copy.openCount(n)}</span></Tooltip> : C.scope}</span>}
      onClick={() => { if (c.poppedViewId) void preload().views.focus(c.poppedViewId); else void actions.openAppMaster(); }}
      controlProps={{ 'data-app-master-row': '', 'data-roving': 'nav', 'aria-description': C.hover, ...(c.poppedViewId ? { 'data-popped': '' } : {}), ...c.rowProps, ...(ceoId !== null ? { onDoubleClick: () => c.setRenaming(true) } : {}) }} />
  );
}
