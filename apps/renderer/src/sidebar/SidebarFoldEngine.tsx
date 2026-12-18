import { useEffect } from 'react';
import { useActions, useClient, useIdxStore } from '../store/context';
import { isListedProject } from '../store/selectors';

/**
 * Ticket 1791: a chat's idx_sidebar_projects_fold. Which project rows are open is this window's own sidebar state (`nav.expanded`), so the
 * host asks every window and each one sets it the way its own Collapse all / Expand all buttons do. Nothing is saved but the window's own
 * nav, and nothing is deleted. Renders nothing.
 */
export function SidebarFoldEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  const actions = useActions();
  useEffect(() => client.on('ui.sidebarProjectsFold', (e) => {
    const s = store.getState();
    const listed = Object.values(s.projects).filter((p) => isListedProject(p)).map((p) => p.id);
    const named = e.projectIds && e.projectIds.length > 0 ? new Set(e.projectIds) : null;
    if (!named) { actions.setNav({ expanded: e.open ? listed : [] }); return; }
    const rest = s.nav.expanded.filter((id) => !named.has(id));
    actions.setNav({ expanded: e.open ? [...rest, ...listed.filter((id) => named.has(id))] : rest });
  }), [store, client, actions]);
  return null;
}
