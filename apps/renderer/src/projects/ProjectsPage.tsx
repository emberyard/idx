import { ACTION_COPY, keysFor, PRODUCT_NAME, PROJECTS_PAGE, RENDERER } from '#config';
import { FolderPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { usePageColumn } from '../shell/pageFrame';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject } from '../store/selectors';
import { Button, PageHeader, Tooltip } from '../ui';
import { AddProjectDialog } from './AddProjectDialog';
import { ArchivedProjects } from './ArchivedProjects';
import { useProjectCardsSync } from './cards';
import { ProjectsMenu, ProjectsTable } from './ProjectsTable';
import { useNoTopBar } from '../shell/TopBar';
import { ProjectPage } from './ProjectPage';

/**
 * ticket 1165 (wave 4): Projects, the one place to manage every project: a list with what is working, the picked project's card beside it
 * (ticket 2030), and (ticket 1946) the archived ones folded under the list. ticket 1899: chats have ONE list, the All chats page (⌘⇧K); a project's "All chats" and the "No project" row open it on
 * their chats. Old links (Found folders) land on the matching dialog.
 */
export function ProjectsPage() {
  const { ref: columnRef, max: columnMax, split, main } = usePageColumn<HTMLElement>();
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const legacy = useIdx((s) => s.projectsLegacyTab);
  const projects = useIdx((s) => s.projects);
  const archive = useArchive();
  const noBar = useNoTopBar();
  const total = useMemo(() => Object.values(projects).filter(isListedProject).length, [projects]);
  const [adding, setAdding] = useState(legacy === 'found');
  // With no listed project there is no search box, so a stored search narrows nothing.
  const query = useIdx((s) => s.nav.homeFilter);
  const allChats = (id: string | null): void => actions.openAllChats(id, undefined, { noProject: id === null });
  // Chats of projects that are not open in this window are not in the store yet: loaded once.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  useProjectCardsSync();
  // ticket 1259 (large display): on a big window Projects is list + detail: the table at the left, one project's chats beside it (the most
  // recently opened project until another is picked).
  const recentId = useMemo(() => Object.values(projects).filter(isListedProject).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]?.id, [projects]);
  // ticket 1259 round 2: picking a project shows its page: beside the list on a big window (the most recently opened one until another is picked),
  // instead of the list on a smaller one (with Back).
  const [picked, setPicked] = useState<string | null>(null);
  // A link's target is used once. "Archive" leaves a project's page on a narrow window: the fold it points at is under the list.
  useEffect(() => {
    if (!legacy) return;
    if (legacy === 'archived') setPicked(null);
    store.setState({ projectsLegacyTab: null });
  }, [legacy, store]);
  // ticket 2030: list and detail stand side by side wherever both have room; a narrow main area drills in instead.
  const sideBySide = main !== null && main >= RENDERER.projects.sideBySideMinWidth && total > 0;
  const pageId = picked && projects[picked] && isListedProject(projects[picked]) ? picked : sideBySide ? recentId ?? null : null;
  const archived = <ArchivedProjects data={archive.data ?? null} query={total > 0 ? query : ''} />;
  const list = <ProjectsTable onAllChats={allChats} onAdd={() => setAdding(true)} selectedId={pageId} onSelect={setPicked} below={archived} />;
  const panel = sideBySide ? (
    <div data-projects-split className="grid min-h-0 flex-1 grid-cols-[calc(var(--spacing)*90)_minmax(0,1fr)] gap-6">
      <div className="flex min-h-0 min-w-0 flex-col">{list}</div>
      <div data-testid="projects-detail" data-drill={pageId ?? 'none'} className="-mt-1 min-h-0 min-w-0 overflow-y-auto">
        {pageId ? <ProjectPage projectId={pageId} onAllChats={() => allChats(pageId)} /> : <p className="type-meta text-muted-foreground">{PROJECTS_PAGE.page.pick}</p>}
      </div>
    </div>
  ) : pageId ? <ProjectPage projectId={pageId} onBack={() => setPicked(null)} onAllChats={() => allChats(pageId)} /> : list;

  // With no header over the page its menu stands where every header's menu does; else it closes the title row.
  const corner = noBar && sideBySide;
  const menu = <ProjectsMenu onNoProject={() => allChats(null)} {...(corner ? { className: 'app-no-drag absolute right-2 top-3.5 layer-sticky' } : {})} />;
  return (
    <>
    <section ref={columnRef} aria-label={PROJECTS_PAGE.title} data-projects-page data-page-column data-testid="projects-page" style={{ maxWidth: `calc(var(--spacing) * 28 + ${split ?? columnMax}px)` }} className={cn('@container mx-auto flex h-full min-h-0 min-w-0 w-full flex-col gap-5.5 overflow-y-auto pb-12', noBar && 'pt-5.5', sideBySide ? 'px-14' : 'px-6')}>
      <PageHeader testId="projects-header" title={PROJECTS_PAGE.title} className="[&>div]:min-h-7"
        actions={<>
        <Tooltip label={ACTION_COPY.newSandboxHint(PRODUCT_NAME)} keys={keysFor('sandbox.new')}>
          <Button size="sm" variant="secondary" data-makes onClick={() => void actions.newSandbox()}>{PROJECTS_PAGE.newSandboxLabel}</Button>
        </Tooltip>
        <Tooltip label={PROJECTS_PAGE.addProjectHint} keys={keysFor('project.open')}>
          <Button size="sm" variant="primary" data-testid="projects-add" data-makes onClick={() => setAdding(true)}><FolderPlus aria-hidden />{PROJECTS_PAGE.addProject}</Button>
        </Tooltip>
        {corner ? null : menu}
        </>} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{panel}</div>
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} />
    </section>
    {corner ? menu : null}
    </>
  );
}
