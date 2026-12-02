import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Network } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Row } from '../ui';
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
  if (!on) return null;
  const n = counts?.open ?? 0;
  return (
    <Row variant="list" size="md" title={label} leading={<Network aria-hidden />} selected={active} accent={active}
      meta={<span className="text-xs text-sidebar-subtle-foreground">{n > 0 ? <span data-master-open={n} title={MASTER_CHAT.master.copy.openCount(n)} className="tabular-nums">{MASTER_CHAT.master.copy.openCount(n)}</span> : C.scope}</span>}
      onClick={() => void actions.openAppMaster()}
      controlProps={{ 'data-app-master-row': '', 'data-roving': 'nav', 'aria-description': C.hover }} />
  );
}
