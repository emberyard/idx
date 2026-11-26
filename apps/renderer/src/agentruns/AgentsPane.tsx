import { AGENT_RUNS, CHAT_MEMORY, HEALTH } from '#config';
import { Bot, Ellipsis } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChatLinksProvider } from '../chat/ChatLinks';
import { DetailLevelContext, useChatDetailLevel } from '../chat/detailLevel';
import { ProjectRootContext } from '../chat/ToolStep';
import { CliLoadedView } from '../details/CliLoadedView';
import { MemoryView } from '../details/MemoryView';
import { TimelineView } from '../details/TimelineView';
import { GroupTabs } from '../panel/GroupSlot';
import { cn } from '../lib/cn';
import { useChatSessionId } from '../store/chatScope';
import { useLab } from '../store/labs';
import { useActions, useIdx } from '../store/context';
import { Button, Chip, EmptyState, IconButton, StopConfirm, Tabs, Tooltip, useStopConfirm } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { FoldScopeContext } from '../ui/Fold';
import { menuModel } from '../ui/menuModel';
import { useTabClose } from '../ui/TabCloseMenu';
import { useAgentsMemory, useAgentsView } from './agentsMemory';
import { ListRow } from './RunRows';
import { RunDot } from './RunDot';
import { RunView } from './RunView';
import { type AgentRun, filterRuns, RUN_FILTERS, type RunFilter } from './runs';
import { useChatRuns } from './useRuns';
import { LeadChoice, WorkerRows } from '../orchestration/LeadStrip';
import { listedCount, useWorkerCount } from './listed';
export { listedCount };

type Sub = 'run' | 'loaded' | 'memory' | 'timeline';

/**
 * The list: filter chips (with Stop all while something works), then one row per run in thread order. `stacked`: the chat's workers sit
 * above it, so the pane scrolls as one column (ticket 1408: a short scroll box of workers cut a row in half against the filter chips).
 */
function AllList({ runs, counts, filter, sessionId, stacked = false }: { runs: AgentRun[]; counts: Record<RunFilter, number>; filter: RunFilter; sessionId: string; stacked?: boolean }) {
  const actions = useActions();
  const mem = useAgentsMemory.getState();
  const session = useIdx((s) => s.sessions[sessionId]);
  const stop = useStopConfirm();
  const shown = useMemo(() => filterRuns(runs, filter), [runs, filter]);
  const stoppable = useMemo(() => runs.filter((r) => (r.state === 'working' || r.state === 'needs') && r.item.task?.status === 'running'), [runs]);
  return (
    <div data-agents-all data-stacked={stacked || undefined} className={stacked ? 'flex flex-none flex-col' : 'flex min-h-0 flex-1 flex-col'}>
      <div role="group" aria-label={AGENT_RUNS.pane.filterLabel} className={`flex shrink-0 flex-wrap items-center gap-1 px-3 pb-1.5${stacked ? ' pt-1.5' : ''}`}>
        {RUN_FILTERS.map((f) => (
          <Chip key={f} variant="filter" size="md" selected={filter === f} data-run-filter={f} testId={`agents-filter-${f}`}
            label={`${AGENT_RUNS.pane.filters[f]} ${counts[f]}`} ariaLabel={`${AGENT_RUNS.pane.filters[f]}, ${counts[f]}`}
            icon={f === 'needs' ? <RunDot state="needs" label="" /> : f === 'stopped' ? <RunDot state="stopped" label="" /> : undefined}
            onClick={() => mem.setFilter(sessionId, f)} />
        ))}
        {counts.working > 0 && stoppable.length > 0 ? <Button ref={stop.trigger} size="sm" variant="quiet" className="ml-auto" data-agents-stop-all aria-expanded={stop.asking} onClick={stop.ask}>{AGENT_RUNS.pane.stopAll}</Button> : null}
      </div>
      {stop.asking ? (
        <StopConfirm className="px-3 pb-1.5" question={AGENT_RUNS.pane.stopAllAsk(stoppable.length)}
          onConfirm={() => { stop.close(); for (const r of stoppable) if (r.item.task) void actions.stopTask(sessionId, r.item.task.taskId); }} onCancel={stop.close} />
      ) : null}
      <div role="list" aria-label={AGENT_RUNS.pane.listLabel} className={stacked ? 'flex flex-col gap-px px-2 pb-3' : 'flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-3'}>
        {shown.length === 0 ? <p className="px-2 py-3 type-meta text-muted-foreground">{AGENT_RUNS.pane.emptyFilter}</p> : shown.map((r) => (
          <div key={r.id} role="listitem"><ListRow run={r} session={session} onOpen={() => mem.open(sessionId, r.id)} /></div>
        ))}
      </div>
    </div>
  );
}

/** The Agents group's view for the chat in front: tabs in its header (the list, then each opened run), and the list or the run in front. */
export function AgentsPane({ projectId }: { projectId: string }) {
  const chat = useChatSessionId();
  const actions = useActions();
  const { runs, counts } = useChatRuns(chat);
  const view = useAgentsView(chat);
  const mem = useAgentsMemory.getState();
  const project = useIdx((s) => s.projects[projectId]);
  const session = useIdx((s) => (chat ? s.sessions[chat] : undefined));
  const { level } = useChatDetailLevel(chat);
  const memoryOn = useLab(CHAT_MEMORY.labId).allows({ projectId });
  const timelineOn = useLab(HEALTH.labId).allows({ projectId });
  const [sub, setSub] = useState<{ key: string; kind: Sub }>({ key: '', kind: 'run' });
  const [menu, setMenu] = useState(false);
  const menuAnchor = useRef<HTMLSpanElement>(null);
  // ticket 1329: the header counts every row the list shows: the reply's own agents and this chat's workers.
  const workerCount = useWorkerCount(chat);
  const listed = listedCount(counts.total, workerCount);
  const tabs = view.tabs.filter((id) => runs.some((r) => r.id === id));
  const front = view.active !== 'all' && tabs.includes(view.active) ? view.active : 'all';
  const frontRun = front === 'all' ? undefined : runs.find((r) => r.id === front);
  // ticket 1374: the shared tab closing actions on the run tabs. Closing a run's tab only takes it off this row (the run keeps going), so it never asks.
  const closeRun = (id: string) => { if (chat) useAgentsMemory.getState().close(chat, id); };
  const tabClose = useTabClose({
    tabs: useMemo(() => tabs.map((id) => ({ id })), [tabs.join('\u0000')]), // eslint-disable-line react-hooks/exhaustive-deps
    front: front === 'all' ? null : front, noun: { one: 'tab', many: 'tabs' }, moreTestId: 'agents-tabs-more',
    closeOne: closeRun, closeMany: (ids) => { for (const id of ids) closeRun(id); },
  });
  const subKind: Sub = sub.key === `${chat}:${front}` ? sub.kind : 'run';
  // Follow: the run that works now comes to the front, once per run.
  const working = useMemo(() => runs.filter((r) => r.state === 'working' || r.state === 'needs').at(-1)?.id ?? null, [runs]);
  useEffect(() => { if (chat && view.follow && working) useAgentsMemory.getState().open(chat, working); }, [chat, view.follow, working]);
  const filterCounts: Record<RunFilter, number> = { all: counts.total, needs: counts.needs, stopped: counts.stopped, working: counts.working, done: counts.done };
  const pick = (kind: Sub) => setSub({ key: `${chat}:${front}`, kind });
  const entries: MenuEntry[] = menu ? menuModel([
    { kind: 'item', id: 'loaded', label: AGENT_RUNS.run.menuLoaded, onSelect: () => pick('loaded') },
    ...(memoryOn ? [{ kind: 'item', id: 'knows', label: AGENT_RUNS.run.menuKnows, onSelect: () => pick('memory') } satisfies MenuEntry] : []),
    ...(timelineOn ? [{ kind: 'item', id: 'timeline', label: AGENT_RUNS.run.menuTimeline, onSelect: () => pick('timeline') } satisfies MenuEntry] : []),
  ]) : [];
  if (!chat) return <EmptyState variant="page" icon={Bot} title={AGENT_RUNS.pane.emptyTitle} description={AGENT_RUNS.pane.emptyBody} />;
  return (
    <div data-testid="agents-pane" data-front={front} className="flex min-h-0 flex-1 flex-col">
      <GroupTabs>
        <Tabs label={AGENT_RUNS.name} variant="underline" value={front === 'all' ? 'all' : ''} onValueChange={() => mem.activate(chat, 'all')}
          items={[{ value: 'all', label: AGENT_RUNS.pane.all(listed), attrs: { 'data-agents-tab': 'all', 'data-agents-count': String(listed) } }]} />
        {tabs.length > 0 ? (
          <span className="contents" {...tabClose.stripProps}>
          <Tabs label={AGENT_RUNS.name} variant="underline" value={front === 'all' ? '' : front} onValueChange={(id) => mem.activate(chat, id)}
            onClose={(id) => mem.close(chat, id)} closeLabel={(t) => AGENT_RUNS.pane.closeRun(t.label)} className="min-w-0"
            items={tabs.map((id) => {
              const r = runs.find((x) => x.id === id)!;
              return { value: id, label: r.title, title: r.title, className: 'max-w-details-tab', adornment: <RunDot state={r.state} label={r.word} />, attrs: { 'data-agents-tab': id, 'data-tab-close-id': id } };
            })} />
          {tabClose.more}
          </span>
        ) : null}
        {tabClose.overlay}
        {frontRun ? (
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <Tooltip label={AGENT_RUNS.pane.followHint}>
              <Button look="text" size="sm" variant="quiet" aria-pressed={view.follow} data-follow={view.follow || undefined} className="text-muted-foreground" onClick={() => mem.setFollow(chat, !view.follow)}>{AGENT_RUNS.pane.follow}</Button>
            </Tooltip>
            <span ref={menuAnchor}><IconButton label={AGENT_RUNS.pane.more} size="sm" variant="quiet" aria-haspopup="menu" aria-expanded={menu} data-agents-more onClick={() => setMenu(true)}><Ellipsis /></IconButton></span>
          </span>
        ) : null}
      </GroupTabs>
      {menu ? <DropdownMenu label={AGENT_RUNS.pane.more} entries={entries} anchorRef={menuAnchor} open onOpenChange={(o) => { if (!o) setMenu(false); }} /> : null}
      <LeadChoice sessionId={chat} />
      <FoldScopeContext.Provider value={chat}>
        <DetailLevelContext.Provider value={level}>
          <ProjectRootContext.Provider value={project?.path ?? ''}>
            <ChatLinksProvider projectId={projectId} root={project?.path ?? ''}>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {front === 'all' || runs.length === 0 ? <WorkerRows sessionId={chat} fill={runs.length === 0} /> : null}
                {runs.length === 0 ? (workerCount > 0 ? null : <EmptyState variant="page" icon={Bot} title={AGENT_RUNS.pane.emptyTitle} description={AGENT_RUNS.pane.emptyBody} />)
                  : front === 'all' ? <AllList runs={runs} counts={filterCounts} filter={view.filter} sessionId={chat} stacked={workerCount > 0} />
                  : !frontRun ? <EmptyState variant="page" icon={Bot} title={AGENT_RUNS.pane.gone} />
                  : subKind === 'loaded' ? <SubBody back={() => pick('run')}><CliLoadedView sessionId={chat} /></SubBody>
                  : subKind === 'memory' ? <SubBody back={() => pick('run')}><MemoryView sessionId={chat} projectId={projectId} /></SubBody>
                  : subKind === 'timeline' ? <SubBody back={() => pick('run')}><TimelineView sessionId={chat} /></SubBody>
                  : <RunView run={frontRun} index={runs.indexOf(frontRun)} total={runs.length} sessionId={chat} />}
              </div>
            </ChatLinksProvider>
          </ProjectRootContext.Provider>
        </DetailLevelContext.Provider>
      </FoldScopeContext.Provider>
    </div>
  );
}

function SubBody({ back, children }: { back: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 pb-1"><Button size="sm" variant="quiet" onClick={back}>{AGENT_RUNS.run.back}</Button></div>
      {children}
    </div>
  );
}
