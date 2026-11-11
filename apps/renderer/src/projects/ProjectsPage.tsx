import { ACTION_COPY, keysFor, LAYOUT, PRODUCT_NAME, PROJECTS_PAGE } from '#config';
import { ArrowLeft, FlaskConical, FolderPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ChatBrowserList } from '../browse/Browser';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useArchive } from '../archive/useArchive';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject, projectLabel } from '../store/selectors';
import { Button, Card, IconButton, Tabs, Tooltip, Truncate } from '../ui';
import { AddProjectDialog } from './AddProjectDialog';
import { ArchivedTabView } from './ArchivedTab';
import { useProjectCardsSync } from './cards';
import { PastChatsTab } from './PastChatsTab';
import { ProjectsTable } from './ProjectsTable';

type ShownTab = 'projects' | 'past' | 'archived';

/**
 * ticket 1165 (wave 4): Projects, the one place to manage every project and find old work. Three tabs: Projects (a table with what needs you and what is
 * working), Past chats (every CLI's saved chats) and Archived (restore, delete). It is not the sidebar: no chat list beside the table. "All chats…" and the
 * "No project" row open one project's chats here, with Back to the table. Old links (the Archive view, Settings > Archive, the Chats-with-no-project and Found
 * folders tabs) land on the matching tab or dialog.
 */
export function ProjectsPage() {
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
  // null = the chats with no project; a string = one project's chats; undefined = the table.
  const [drill, setDrill] = useState<string | null | undefined>(legacy === 'noProject' ? null : undefined);
  const [adding, setAdding] = useState(legacy === 'found');
  // An old link's legacy tab is used once.
  useEffect(() => { if (legacy) store.setState({ projectsLegacyTab: null }); }, [legacy, store]);
  const shown: ShownTab = archiveView ? 'archived' : tab === 'past' || tab === 'archived' ? tab : 'projects';
  useEffect(() => { if (shown !== 'projects') setDrill(undefined); }, [shown]);
  // Chats of projects that are not open in this window are not in the store yet: loaded once, and only for the tabs that count or list them (Past chats and Archived read the host themselves).
  useEffect(() => { if (shown === 'projects' && store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store, shown]);
  useProjectCardsSync();
  const choose = (id: ShownTab) => store.setState((s) => ({
    projectsTab: id,
    projectsLegacyTab: null,
    // The page can be showing as the Archive view (an old link opened it): any tab click makes it the Projects page.
    ...(s.view === 'archive' ? { view: 'projects' as const } : {}),
  }));
  const drillProject = typeof drill === 'string' ? projects[drill] : undefined;
  const panel = (
    <>
        {shown === 'archived' ? <ArchivedTabView data={archive} />
          : shown === 'past' ? <PastChatsTab />
            : drill !== undefined ? (
              <div className="flex min-h-0 flex-1 flex-col" data-testid="projects-chats-drill" data-drill={drill ?? 'none'}>
                <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                  <Tooltip label={PROJECTS_PAGE.backToProjects}>
                    <IconButton label={PROJECTS_PAGE.backToProjects} size="sm" variant="quiet" data-testid="projects-chats-back" onClick={() => setDrill(undefined)}><ArrowLeft /></IconButton>
                  </Tooltip>
                  <h2 className="flex min-w-0 items-center gap-2 card-title text-foreground">
                    {drillProject ? <PlaceIcon project={drillProject} className="size-icon shrink-0 text-muted-foreground" /> : null}
                    <Truncate text={drillProject ? projectLabel(drillProject) : PROJECTS_PAGE.noProject} />
                    <span className="font-normal text-muted-foreground">{'· All chats'}</span>
                    <SandboxBadge project={drillProject} />
                  </h2>
                </div>
                <ChatBrowserList key={drill ?? 'quick'} projectId={drill} onDone={() => undefined} autoFocus />
              </div>
            ) : <ProjectsTable onAllChats={setDrill} onAdd={() => setAdding(true)} />}
    </>
  );
  return (
    <section aria-label={PROJECTS_PAGE.title} data-projects-page data-testid="projects-page" style={{ maxWidth: LAYOUT.projectsColumnWidth }} className="@container mx-auto flex h-full min-h-0 w-full flex-col gap-3 px-page-gutter pb-3 pt-3">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="page-title mr-auto">{PROJECTS_PAGE.title}</h1>
        <Tooltip label={ACTION_COPY.newSandboxHint(PRODUCT_NAME)} keys={keysFor('sandbox.new')}>
          <Button size="sm" variant="ghost" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{PROJECTS_PAGE.newSandboxLabel}</Button>
        </Tooltip>
        <Tooltip label={PROJECTS_PAGE.addProjectHint} keys={keysFor('project.open')}>
          <Button size="sm" variant="secondary" data-testid="projects-add" onClick={() => setAdding(true)}><FolderPlus aria-hidden />{PROJECTS_PAGE.addProject}</Button>
        </Tooltip>
      </header>
      <Tabs label={PROJECTS_PAGE.tablist} variant="underline" idBase="projects" value={shown} onValueChange={choose}
        items={[
          { value: 'projects', label: PROJECTS_PAGE.tabs.projects, badge: total, testId: 'projects-tab-projects' },
          { value: 'past', label: PROJECTS_PAGE.tabs.past, testId: 'projects-tab-past' },
          { value: 'archived', label: PROJECTS_PAGE.tabs.archived, ...(archivedCount ? { badge: archivedCount } : {}), testId: 'projects-tab-archived' },
        ]} />
      {shown === 'archived'
        ? <div id="projects-panel-archived" role="tabpanel" aria-labelledby="projects-tab-archived" className="flex min-h-0 min-w-0 flex-1 flex-col">{panel}</div>
        : <Card padded={false} id={`projects-panel-${shown}`} role="tabpanel" aria-labelledby={`projects-tab-${shown}`} className="flex min-h-0 min-w-0 flex-1 flex-col">{panel}</Card>}
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
