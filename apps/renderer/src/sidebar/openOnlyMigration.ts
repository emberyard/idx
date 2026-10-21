import { DAY_MS, LISTS, PROJECT_CLOSE } from '#config';
import { useEffect } from 'react';
import { useIdx, useIdxStore } from '../store/context';
import { isListedProject, sidebarSections } from '../store/selectors';
import { toast } from '../ui';

/**
 * ticket 415 migration. Before this version the sidebar listed every active project and the tab strip only the tabs. A window whose saved
 * layout predates the flag (`nav.sidebarOpenOnly`) keeps every project its sidebar used to list OPEN, once, so nothing disappears
 * overnight; it then says so quietly, once. Projects open in another window stay there. Dedicated project windows have no list.
 */
export function useOpenOnlyMigration(enabled: boolean): void {
  const store = useIdxStore();
  const ready = useIdx((s) => s.recentLoad.status === 'ready');
  const done = useIdx((s) => s.nav.sidebarOpenOnly);
  useEffect(() => {
    if (!enabled || !ready || done) return;
    const s = store.getState();
    const elsewhere = new Set(Object.values(s.openByWindow).flat());
    const here = new Set(s.windowProjectIds);
    const sections = sidebarSections(s, { here, anywhere: elsewhere }, Date.now(), { days: LISTS.activeDays, cap: LISTS.sidebarActiveProjects, dayMs: DAY_MS });
    const add = [...sections.pinned, ...sections.active].map((i) => i.project.id).filter((id) => !here.has(id) && !elsewhere.has(id) && isListedProject(s.projects[id]));
    store.setState((st) => ({ windowProjectIds: [...st.windowProjectIds, ...add.filter((id) => !st.windowProjectIds.includes(id))], nav: { ...st.nav, sidebarOpenOnly: true } }));
    if (add.length > 0) toast({ title: PROJECT_CLOSE.copy.migrated, durationMs: PROJECT_CLOSE.migratedToastMs });
  }, [enabled, ready, done, store]);
}
