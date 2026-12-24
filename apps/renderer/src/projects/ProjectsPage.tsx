import { ACTION_COPY, keysFor, PRODUCT_NAME, PROJECTS_PAGE } from '#config';
import { FlaskConical, FolderPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { usePageColumn } from '../shell/pageFrame';
import { useArchive } from '../archive/useArchive';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject } from '../store/selectors';
import { Button, PageHeader, Tabs, Tooltip } from '../ui';
import { AddProjectDialog } from './AddProjectDialog';
import { ArchivedTabView } from './ArchivedTab';
import { useProjectCardsSync } from './cards';
import { ProjectsTable } from './ProjectsTable';
import { ProjectPage } from './ProjectPage';

type PageTab = 'projects' | 'archived';

/**
 * ticket 1165 (wave 4): Projects, the one place to manage every project. Two tabs: the projects (a table with what needs you and what is working) and
 * Archived (restore, delete). ticket 1899: chats have ONE list, the All chats page (⌘⇧K); a project's "All chats" and the "No project" row open it on
 * their chats. Old links (the Archive view, Settings > Archive, Found folders) land on the matching tab or dialog.
 */
export function ProjectsPage() {
  const { ref: columnRef, max: columnMax, split } = usePageColumn<HTMLElement>();
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const tab = useIdx((s) => s.projectsTab);
  const legacy = useIdx((s) => s.projectsLegacyTab);
  const archiveView = useIdx((s) => s.view === 'archive');
  const projects = useIdx((s) => s.projects);
  const archive = useArchive();
  const total = useMemo(() => Object.values(projects).filter(isListedProject).length, [projects]);
  const archivedCount = archive.data?.entries.length ?? null;
  const [adding, setAdding] = useState(legacy === 'found');
  // An old link's legacy tab is used once.
  useEffect(() => { if (legacy) store.setState({ projectsLegacyTab: null }); }, [legacy, store]);
  const shown: PageTab = archiveView || tab === 'archived' ? 'archived' : 'projects';
  const allChats = (id: string | null): void => actions.openAllChats(id, undefined, { noProject: id === null });
  // Chats of projects that are not open in this window are not in the store yet: loaded once, and only for the tab that counts them.
  useEffect(() => { if (shown === 'projects' && store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store, shown]);
  useProjectCardsSync();
  const choose = (id: PageTab) => store.setState((s) => ({
    projectsTab: id,
    projectsLegacyTab: null,
    // The page can be showing as the Archive view (an old link opened it): any tab click makes it the Projects page.
    ...(s.view === 'archive' ? { view: 'projects' as const } : {}),
  }));
  // ticket 1259 (large display): on a big window the Projects tab is list + detail: the table at the left, one project's chats beside it (the most
  // recently opened project until another is picked).
  const recentId = useMemo(() => Object.values(projects).filter(isListedProject).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]?.id, [projects]);
  // ticket 1259 round 2: picking a project shows its page: beside the list on a big window (the most recently opened one until another is picked),
  // instead of the list on a smaller one (with Back).
  const [picked, setPicked] = useState<string | null>(null);
  const sideBySide = split !== null && shown === 'projects' && total > 0;
  const pageId = picked && projects[picked] ? picked : sideBySide ? recentId ?? null : null;
  const list = <ProjectsTable onAllChats={allChats} onAdd={() => setAdding(true)} selectedId={pageId} onSelect={setPicked} />;
  const panel = (
    <>
        {shown === 'archived' ? <ArchivedTabView data={archive} />
            : sideBySide ? (
              <div data-projects-split className="grid min-h-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="flex min-h-0 min-w-0 flex-col pr-10">{list}</div>
                {/* ticket 1345: pr-2 is the room for the quiet buttons that pull 8 px past the column (-mr-2, text on the edge); a scroller cut their fill. */}
                <div data-testid="projects-detail" data-drill={pageId ?? 'none'} className="min-h-0 min-w-0 overflow-y-auto border-l border-border pl-10 pr-2">
                  {pageId ? <ProjectPage projectId={pageId} onAllChats={() => allChats(pageId)} /> : <p className="type-meta text-muted-foreground">{PROJECTS_PAGE.page.pick}</p>}
                </div>
              </div>
            )
            : pageId ? <ProjectPage projectId={pageId} onBack={() => setPicked(null)} onAllChats={() => allChats(pageId)} />
            : list}
    </>
  );
  return (
    <section ref={columnRef} aria-label={PROJECTS_PAGE.title} data-projects-page data-page-column data-testid="projects-page" style={{ maxWidth: sideBySide ? split ?? columnMax : columnMax }} className="scrollbar-gutter-stable @container mx-auto flex h-full min-h-0 min-w-0 w-full flex-col gap-4 overflow-y-auto px-page-gutter pb-12 pt-8">
      <PageHeader testId="projects-header" title={PROJECTS_PAGE.title}
        actions={<>
        <Tooltip label={ACTION_COPY.newSandboxHint(PRODUCT_NAME)} keys={keysFor('sandbox.new')}>
          <Button size="sm" variant="quiet" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{PROJECTS_PAGE.newSandboxLabel}</Button>
        </Tooltip>
        <Tooltip label={PROJECTS_PAGE.addProjectHint} keys={keysFor('project.open')}>
          <Button size="sm" variant="quiet" data-testid="projects-add" onClick={() => setAdding(true)}><FolderPlus aria-hidden />{PROJECTS_PAGE.addProject}</Button>
        </Tooltip>
        </>}
        tabs={<Tabs label={PROJECTS_PAGE.tablist} variant="underline" idBase="projects" value={shown} onValueChange={choose}
        items={[
          { value: 'projects', label: PROJECTS_PAGE.tabs.projects, badge: total, testId: 'projects-tab-projects', keys: keysFor('projects.go') },
          { value: 'archived', label: PROJECTS_PAGE.tabs.archived, testId: 'projects-tab-archived', ...(archivedCount ? { badge: archivedCount } : {}) },
        ]} />} />
      <div key={shown} id={`projects-panel-${shown}`} role="tabpanel" aria-labelledby={`projects-tab-${shown}`} className="tab-in flex min-h-0 min-w-0 flex-1 flex-col">{panel}</div>
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
