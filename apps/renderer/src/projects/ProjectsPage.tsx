import { ACTION_COPY, keysFor, PRODUCT_NAME, PROJECTS_PAGE } from '#config';
import { ArrowLeft, FlaskConical, FolderPlus, MessageSquarePlus } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { usePageColumn } from '../shell/pageFrame';
import { ChatBrowserList } from '../browse/Browser';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useArchive } from '../archive/useArchive';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject, projectLabel } from '../store/selectors';
import { Button, IconButton, Segmented, Tabs, Tooltip, Truncate } from '../ui';
import { AddProjectDialog } from './AddProjectDialog';
import { ArchivedTabView } from './ArchivedTab';
import { useProjectCardsSync } from './cards';
import { PastChatsTab } from './PastChatsTab';
import { ProjectsTable } from './ProjectsTable';
import { workingByProject } from './table';
import { useNeedsYouList } from '../store/attention';

type ShownTab = 'projects' | 'idx' | 'past' | 'archived';
/** The page has two tabs; the saved and archived lists are the two filters of the second. */
type PageTab = 'projects' | 'chats';

/**
 * ticket 1165 (wave 4): Projects, the one place to manage every project and find old work. Two tabs: Projects (a table with what needs you and what is
 * working) and All chats, one list with a filter: saved on this Mac (every CLI's chats) or Archived (restore, delete). It is not the sidebar: no chat list beside the table. "All chats…" and the
 * "No project" row open one project's chats here, with Back to the table. Old links (the Archive view, Settings > Archive, the Chats-with-no-project and Found
 * folders tabs) land on the matching tab or dialog.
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
  const needsTotal = useNeedsYouList().length;
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const workingTotal = useMemo(() => [...workingByProject({ sessions, pendingArchive }).values()].reduce((a, b) => a + b, 0), [sessions, pendingArchive]);
  // null = the chats with no project; a string = one project's chats; undefined = the table.
  const [drill, setDrill] = useState<string | null | undefined>(legacy === 'noProject' ? null : undefined);
  const [adding, setAdding] = useState(legacy === 'found');
  // An old link's legacy tab is used once.
  useEffect(() => { if (legacy) store.setState({ projectsLegacyTab: null }); }, [legacy, store]);
  const shown: ShownTab = archiveView ? 'archived' : tab === 'idx' || tab === 'past' || tab === 'archived' ? tab : 'projects';
  useEffect(() => { if (shown !== 'projects') setDrill(undefined); }, [shown]);
  // Chats of projects that are not open in this window are not in the store yet: loaded once, and only for the tabs that count or list them (Past chats and Archived read the host themselves).
  useEffect(() => { if ((shown === 'projects' || shown === 'idx') && store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store, shown]);
  useProjectCardsSync();
  const choose = (id: ShownTab) => store.setState((s) => ({
    projectsTab: id,
    projectsLegacyTab: null,
    // The page can be showing as the Archive view (an old link opened it): any tab click makes it the Projects page.
    ...(s.view === 'archive' ? { view: 'projects' as const } : {}),
  }));
  const pageTab: PageTab = shown === 'projects' ? 'projects' : 'chats';
  // ticket 1259 (large display): on a big window the Projects tab is list + detail: the table at the left, one project's chats beside it (the most
  // recently opened project until "All chats…" on a row picks another), instead of the chats replacing the table.
  const recentId = useMemo(() => Object.values(projects).filter(isListedProject).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]?.id, [projects]);
  const sideBySide = split !== null && shown === 'projects' && total > 0;
  const detailId = drill !== undefined ? drill : recentId ?? null;
  const detailProject = typeof detailId === 'string' ? projects[detailId] : undefined;
  const drillProject = typeof drill === 'string' ? projects[drill] : undefined;
  const panel = (
    <>
        {shown === 'archived' ? <ChatsFilter shown={shown} archivedCount={archivedCount} choose={choose}><ArchivedTabView data={archive} /></ChatsFilter>
          : shown === 'idx' ? <ChatsFilter shown={shown} archivedCount={archivedCount} choose={choose}><ChatBrowserList projectId={null} everywhere /></ChatsFilter>
          : shown === 'past' ? <ChatsFilter shown={shown} archivedCount={archivedCount} choose={choose}><PastChatsTab /></ChatsFilter>
            : sideBySide ? (
              <div data-projects-split className="grid min-h-0 flex-1 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-8">
                <div className="min-h-0 min-w-0 overflow-y-auto"><ProjectsTable onAllChats={setDrill} onAdd={() => setAdding(true)} /></div>
                <aside aria-label={PROJECTS_PAGE.detailLabel} data-testid="projects-detail" data-drill={detailId ?? 'none'} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border">
                  <h2 className="flex min-w-0 items-center gap-2 px-4 pt-3 card-title text-foreground">
                    {detailProject ? <PlaceIcon project={detailProject} className="size-icon shrink-0 text-muted-foreground" /> : null}
                    <Truncate text={detailProject ? projectLabel(detailProject) : PROJECTS_PAGE.noProject} />
                    <SandboxBadge project={detailProject} />
                  </h2>
                  {/* The project page starts work at once: one button opens a new chat in this project (the real message box, focused). */}
                  {detailProject ? (
                    <div className="flex flex-col gap-2 px-4 pb-3 pt-3">
                      <Button variant="secondary" data-testid="projects-detail-new-chat" onClick={() => void actions.newChatInProject(detailProject.id)} className="w-full justify-start">
                        <MessageSquarePlus aria-hidden />{PROJECTS_PAGE.detailNewChat(projectLabel(detailProject))}
                      </Button>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button size="sm" variant="quiet" onClick={() => actions.openSettings('rules')}>{PROJECTS_PAGE.detailRules}</Button>
                        <Button size="sm" variant="quiet" onClick={() => actions.openActivity()}>{PROJECTS_PAGE.detailScheduled}</Button>
                      </div>
                    </div>
                  ) : null}
                  <div className="border-t border-border" />
                  <ChatBrowserList key={detailId ?? 'quick'} projectId={detailId} onDone={() => undefined} autoFocus={drill !== undefined} />
                </aside>
              </div>
            )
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
    <section ref={columnRef} aria-label={PROJECTS_PAGE.title} data-projects-page data-page-column data-testid="projects-page" style={{ maxWidth: sideBySide ? split ?? columnMax : columnMax }} className="scrollbar-gutter-stable @container mx-auto flex h-full min-h-0 w-full flex-col gap-4 overflow-y-auto px-page-gutter pb-12 pt-8">
      <header className="flex flex-wrap items-end gap-2 pb-1">
        <div className="mr-auto flex min-w-0 flex-col gap-1">
          <h1 className="page-title">{PROJECTS_PAGE.title}</h1>
          {total > 0 ? <p data-testid="projects-summary" className="type-meta text-muted-foreground">{PROJECTS_PAGE.summary(total, needsTotal, workingTotal)}</p> : null}
        </div>
        <Tooltip label={ACTION_COPY.newSandboxHint(PRODUCT_NAME)} keys={keysFor('sandbox.new')}>
          <Button size="sm" variant="secondary" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{PROJECTS_PAGE.newSandboxLabel}</Button>
        </Tooltip>
        <Tooltip label={PROJECTS_PAGE.addProjectHint} keys={keysFor('project.open')}>
          <Button size="sm" variant="secondary" data-testid="projects-add" onClick={() => setAdding(true)}><FolderPlus aria-hidden />{PROJECTS_PAGE.addProject}</Button>
        </Tooltip>
      </header>
      <Tabs label={PROJECTS_PAGE.tablist} variant="underline" idBase="projects" value={pageTab} onValueChange={(t: PageTab) => choose(t === 'chats' ? (shown === 'archived' || shown === 'past' ? shown : 'idx') : 'projects')}
        items={[
          { value: 'projects', label: PROJECTS_PAGE.tabs.projects, badge: total, testId: 'projects-tab-projects' },
          { value: 'chats', label: PROJECTS_PAGE.tabs.chats, testId: 'projects-tab-chats' },
        ]} />
      <div key={pageTab} id={`projects-panel-${pageTab}`} role="tabpanel" aria-labelledby={`projects-tab-${pageTab}`} className="tab-in flex min-h-0 min-w-0 flex-1 flex-col">{panel}</div>
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}

/** The All chats tab: one filter between the chats the CLIs saved on this Mac and the ones archived here. */
function ChatsFilter({ shown, archivedCount, choose, children }: { shown: ShownTab; archivedCount: number | null; choose(t: ShownTab): void; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="projects-chats-filter" data-filter={shown}>
      <Segmented label={PROJECTS_PAGE.chatFilters.label} size="xs" className="ml-3 self-start" value={shown} onValueChange={(v) => choose(v)}
        options={[{ value: 'idx', label: PROJECTS_PAGE.chatFilters.inIdx }, { value: 'past', label: PROJECTS_PAGE.chatFilters.saved }, { value: 'archived', label: PROJECTS_PAGE.chatFilters.archived, ...(archivedCount ? { badge: archivedCount } : {}) }]} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
