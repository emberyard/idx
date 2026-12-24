import { APP_MEMORY, BACKGROUND_REPLY, BACKGROUND_WORK, BROWSER_LOAD, CHAT_MEMORY, CLI_FEATURES, CLI_LOADED, CONTEXT_CHANGES, CONTEXT_INTEL, DETAILS, HEALTH, keysFor, LIST_CAPS, PANEL_EMPTY, shortcutInfo, TAB_CLOSE } from '#config';
import { useMemoryShown } from './memoryShown';
import { Bot, BookOpen, Copy, FileCode, FileImage, FileJson, FileSpreadsheet, FileText, FileType, FileVideo, History, Layers, type LucideIcon, PanelRight, Radio, Square, SquareTerminal } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ChatLinksProvider } from '../chat/ChatLinks';
import { DetailLevelContext, useChatDetailLevel } from '../chat/detailLevel';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { ProjectRootContext } from '../chat/ToolStep';
import { Entry } from '../chat/WorkRow';
import { TimelineView } from './TimelineView';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { matchShortcut } from '../keys/shortcuts';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import type { ContextChangesView } from '../host/rpc';
import { useChatSessionId } from '../store/chatScope';
import { Button, EmptyState, IconButton, StatusGlyph, Tooltip } from '../ui';
import { splitTabs, tabsToShow, useStripRoom } from '../ui/TabOverflow';
import { GroupTabs } from '../panel/GroupSlot';
import { PaneTab, PaneTabList } from '../ui/PaneTab';
import { useTabClose } from '../ui/TabCloseMenu';
import { TAB, useTabFont, useTabWidths } from '../ui/tabFit';
import { type PickerCopy, type PickerTab, TabPicker } from '../ui/TabPicker';
import { registerPanelCloser } from '../store/closeFocused';
import { fileKindOf } from './fileKinds';
import { fileTabName } from './openedTabs';
import { useOverlayStore } from '../ui/overlay';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { FoldScopeContext } from '../ui/Fold';
import { type AgentItem, agentDurationMs, agentIdentity, agentResultText, agentState, agentStepCount, agentStepsLabel, agentTickMs, agentTokens } from './agentFacts';
import { type ItemRef, itemKey } from './itemRef';
import { agentItemsOf, resolveItem, useChatTimeline, type Resolved } from './useChatItems';
import { DiffItemView, OutputView, PlanView, TodosView } from './ItemViews';
import { FileView } from './FileView';
import { AgentVersionLine } from './AgentVersionLine';
import { JobLogView } from './JobLogView';
import { ReplyView } from './ReplyView';
import { jobTitle } from '../chat/jobs';
import { chatTasks } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { EMPTY_MESSAGES } from '../store/store';
import { CliLoadedView } from './CliLoadedView';
import { ContextChangesSection } from '../chat/ContextChangesSection';
import { SubagentBoard } from '../subagents/SubagentBoard';
import { useSubagentBoard } from '../subagents/boardStore';
import { MemoryView } from './MemoryView';
import { GivenPanel } from '../memory/GivenPanel';
import { LayersView } from './LayersView';
import { toolIcon } from '../chat/tools';
import { projectRelative } from '../chat/paths';
import { str, toolSummary, toolTitle } from '../chat/toolSteps';
import { focusDetailsHeader, useDetails } from './useDetails';
import { detailsMemory } from './detailsMemory';
import { MoreIcon } from '../ui/icons';

const K = {
  next: shortcutInfo('details.next').keys, prev: shortcutInfo('details.prev').keys,
  close: shortcutInfo('details.closeItem').keys, dismiss: shortcutInfo('details.dismiss').keys,
  back: shortcutInfo('details.back').keys, forward: shortcutInfo('details.forward').keys, follow: shortcutInfo('details.follow').keys,
};
const hit = (e: KeyboardEvent, keys: readonly string[]) => keys.some((k) => matchShortcut(e, k));
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

const PICKER_COPY: PickerCopy = { allTabs: DETAILS.copy.allTabs, allTabsLabel: DETAILS.copy.allTabsLabel, search: BROWSER_LOAD.tabs.search, noMatch: BROWSER_LOAD.tabs.noMatch, closeOthers: BROWSER_LOAD.tabs.closeOthers, closeAll: BROWSER_LOAD.tabs.closeAll, closeTab: (label) => `${DETAILS.copy.closeItem}: ${label}` };

/** ticket 1338: a file tab's icon says its kind: a picture, code, a table, data, a PDF, or a document. */
function fileIcon(path: string): LucideIcon {
  switch (fileKindOf(path)) {
    case 'image': case 'svg': return FileImage;
    case 'pdf': return FileType;
    case 'video': return FileVideo;
    case 'code': case 'html': case 'notebook': return FileCode;
    case 'csv': return FileSpreadsheet;
    case 'json': return FileJson;
    default: return FileText;
  }
}

/** One tab's name, its tooltip (the full path of a file, the whole name otherwise) and icon, from the transcript when it is loaded. */
function tabInfo(items: ReturnType<typeof useChatTimeline>, ref: ItemRef, root: string, pictures: Readonly<Record<string, number>>, messages: readonly Message[]): { label: string; tip: string; Icon: LucideIcon } {
  // ticket 1338: a file needs no transcript: its name and path are its reference.
  if (ref.kind === 'file') return { label: fileTabName(ref.id, pictures[ref.id]), tip: ref.id, Icon: fileIcon(ref.id) };
  // ticket 1410: a job's log is named after the job.
  if (ref.kind === 'job') {
    const t = chatTasks(messages).find((x) => x.taskId === ref.id);
    const name = t ? jobTitle(t, messages) : BACKGROUND_WORK.untitled;
    return { label: BACKGROUND_WORK.log.tab(name).slice(0, DETAILS.tabLabelMaxChars), tip: t?.description || name, Icon: SquareTerminal };
  }
  const r = resolveItem(items, ref);
  if (r?.kind === 'reply') { const n = r.title.replace(/^[^:]+: /, ''); return { label: BACKGROUND_REPLY.details.tab(n).slice(0, DETAILS.tabLabelMaxChars), tip: r.title, Icon: FileText }; }
  const one = (label: string, Icon: LucideIcon) => ({ label, tip: label, Icon });
  if (!r) return one('Unavailable', Bot);
  if (r.kind === 'agent') {
    const { type, description } = agentIdentity(r.item);
    return one(description ? `${type} \u00b7 ${description}` : type, Bot);
  }
  if (r.kind === 'todos') return one(DETAILS.copy.kindLabel.todos!, toolIcon(DETAILS.todoTool));
  if (r.kind === 'file') return one(r.path.split('/').pop() ?? r.path, fileIcon(r.path));
  if (r.kind === 'job') return one(DETAILS.copy.kindLabel.job!, SquareTerminal);
  if (r.kind === 'plan') return one(DETAILS.copy.kindLabel.plan!, toolIcon(DETAILS.planTool));
  if (r.kind === 'diff') {
    const path = str(r.call.input, 'file_path') ?? str(r.call.input, 'notebook_path') ?? r.call.name;
    return one(`${DETAILS.copy.kindLabel.diff} \u00b7 ${projectRelative(root, path)}`, toolIcon(r.call.name));
  }
  return one(`${toolTitle(r.call.name, r.call.input)} \u00b7 ${toolSummary(r.call.name, r.call.input, (p) => projectRelative(root, p))}`.slice(0, DETAILS.tabLabelMaxChars), toolIcon(r.call.name));
}

/**
 * ticket 1338: the Opened pane's tab row, drawn like the Browser pane's (the same `PaneTab`, in the group header): one tab per open item, the one
 * in front marked, × on it and on hover. Tabs that do not fit go under "All tabs N" (measured as the Browser row measures; the tab in front
 * always stays). Arrow keys move along the row. `tail` (Follow, More) sits at the row's end.
 */
function OpenedTabs({ chat, items, root, tail }: { chat: string; items: ReturnType<typeof useChatTimeline>; root: string; /** ticket 1899: one menu at the row's end: `closing` = the rows that close many tabs. */ tail: (closing: MenuEntry[]) => ReactNode }) {
  const { details, closeItem } = useDetails(chat);
  // The row is moved into the group header once that exists (a portal), so it is measured on the element it ends up on, not the first one.
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null);
  const stripRef = useMemo(() => ({ current: stripEl }), [stripEl]);
  const strip = useStripRoom(stripRef);
  const [allOpen, setAllOpen] = useState(false);
  const messages = useIdx((s) => s.messages[chat] ?? EMPTY_MESSAGES);
  const tabs = details.tabs.map((ref, i) => ({ id: itemKey(ref), i, ref, ...tabInfo(items, ref, root, details.pictures, messages) }));
  const activeKey = details.active ? itemKey(details.active) : null;
  // The room is re-read after the "All tabs N" chip shows, so it is counted once (see tabsToShow).
  const chipShown = useRef(false);
  const fit = splitTabs(tabs, activeKey, tabsToShow(tabs.length, strip.room, TAB.min, TAB.gap, LIST_CAPS.tabStrip, chipShown.current));
  chipShown.current = fit.overflow.length > 0;
  const select = (ref: ItemRef) => detailsMemory.activate(chat, ref);
  // ticket 1338: each shown tab gets its width: its whole name when there is room (up to the max); the front tab keeps its width longest.
  const font = useTabFont(stripEl, fit.visible.length);
  const widths = useTabWidths(fit.visible.map((t) => t.label), fit.visible.findIndex((t) => t.id === activeKey), strip.room, font);
  // ticket 1374: the shared tab closing actions (right-click, the row's one ⋯, middle click, ⌥⌘W). An open item is a view of the chat or a file
  // (nothing here edits), so closing many never asks; there is no reopen for this pane.
  const closeById = (id: string) => { const t = tabs.find((x) => x.id === id); if (t) closeItem(t.ref); };
  const tabClose = useTabClose({
    tabs, front: activeKey, noun: { one: 'item', many: 'items' }, closeKeys: keysFor('close.focused'), moreTestId: 'opened-tabs-more',
    closeOne: closeById, closeMany: (ids) => { for (const id of ids) closeById(id); },
  });
  return (
    <GroupTabs>
      <div ref={setStripEl} data-testid="opened-tabrow" className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto" {...tabClose.stripProps}>
        <PaneTabList label={DETAILS.copy.tabs} onActivate={(id) => { const t = tabs.find((x) => x.id === id); if (t) select(t.ref); }}>
          {fit.visible.map((t, i) => (
            <PaneTab key={t.id} data-details-tab={t.id} {...tabClose.tabAttrs(t.id)}
              domId={`opened-tab-${t.i}`} tabId={t.id} selected={t.id === activeKey} icon={<t.Icon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
              label={t.label} {...(t.ref.kind === 'file' ? { cut: 'middle' as const } : {})} tip={t.tip} onSelect={() => select(t.ref)}
              closeLabel={`${DETAILS.copy.closeItem}: ${t.label}`} closeKeys={keysFor('close.focused')} onClose={() => closeItem(t.ref)}
              width={widths?.[i]}
              // A keyboard open moves focus to the tab in front.
              {...(t.id === activeKey ? { tabAttrs: { 'data-details-header': true } } : {})} />
          ))}
        </PaneTabList>
        {/* ticket 1338: the same searchable list as the Browser pane's "All tabs N". */}
        <TabPicker tabs={tabs.map((t): PickerTab => ({ id: t.id, label: t.label, detail: t.ref.kind === 'file' ? projectRelative(root, t.ref.id) : t.tip, icon: <t.Icon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />, group: DETAILS.copy.tab, current: t.id === activeKey }))}
          groups={[DETAILS.copy.tab]} copy={PICKER_COPY} open={allOpen} onOpenChange={setAllOpen} showButton={fit.overflow.length > 0} testId="opened-all-tabs" listTestId="opened-tab-picker"
          onSelect={(id) => { const t = tabs.find((x) => x.id === id); if (t) select(t.ref); }}
          onClose={(id) => { const t = tabs.find((x) => x.id === id); if (t) closeItem(t.ref); }}
          onCloseMany={(which, pivot) => void tabClose.request(which, pivot)} />
        {tail(tabs.length < 2 || !activeKey ? [] : [
          { kind: 'item', id: 'close-others', label: TAB_CLOSE.copy.closeOthers, onSelect: () => void tabClose.request('others', activeKey) },
          { kind: 'item', id: 'close-all', label: TAB_CLOSE.copy.closeAll, keys: keysFor('tabs.closeAll'), onSelect: () => void tabClose.request('all', activeKey) },
        ])}
      </div>
      {tabClose.overlay}
    </GroupTabs>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h3 className="group-label text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function AgentView({ item, chat }: { item: AgentItem; chat: string }) {
  const actions = useActions();
  const canStop = useIdx((s) => s.sessions[chat]?.status === 'working') || item.task?.background === true;
  const { task } = item;
  const { type, description, prompt } = agentIdentity(item);
  const { state, denial } = agentState(item);
  const running = state.glyph === 'working';
  const now = useNow(agentTickMs(running));
  const steps = agentStepCount(item);
  const ms = agentDurationMs(item, now);
  const tokens = agentTokens(item);
  const result = agentResultText(item);
  const stats = [steps > 0 ? agentStepsLabel(steps) : null, ms !== null ? formatDuration(ms) : null, tokens].filter((x): x is string => x !== null);
  return (
    <div data-testid="agent-view" data-status={task?.status ?? (item.live ? 'running' : 'completed')} className="flex min-w-0 flex-col gap-4 p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 data-testid="agent-title" className="shrink-0 card-title">{type}</h2>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><StatusGlyph kind={state.glyph} label={state.label} />{state.label}</span>
          <span className="flex-1" />
          {running && task && canStop ? (
            <Button size="sm" variant="quiet" aria-label={`Stop ${type}`} onClick={() => void actions.stopTask(chat, task.taskId)}><Square />{DETAILS.copy.stop}</Button>
          ) : null}
        </div>
        {description ? <p className="text-sm text-muted-foreground wrap-anywhere">{description}</p> : null}
        {stats.length > 0 ? <p className="text-xs text-muted-foreground tabular-nums">{stats.join(' · ')}</p> : null}
        {!denial && task?.status === 'failed' && task.error ? <p className="text-xs text-danger-text wrap-anywhere">{task.error}</p> : null}
      </div>
      {prompt ? (
        <Section title={DETAILS.copy.prompt}>
          <pre data-testid="agent-prompt" className="max-h-composer-max overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-well-border bg-well p-2 type-code text-well-foreground">{prompt}</pre>
        </Section>
      ) : null}
      <Section title={`${DETAILS.copy.steps}${steps > 0 ? ` · ${steps}` : ''}`}>
        {item.steps.length > 0
          ? <div data-testid="agent-steps">{item.steps.map((e, i) => <Entry key={i} entry={e} live={item.live} now={now} foldId={`${item.id}:thinking:${i}`} />)}</div>
          : <p className="text-xs text-muted-foreground">{running ? DETAILS.copy.starting : DETAILS.copy.noSteps}</p>}
      </Section>
      <Section title={DETAILS.copy.result}>
        {result ? (
          <>
            <div data-testid="agent-result" className="text-sm"><Markdown text={result} /></div>
            <Button size="sm" variant="quiet" className="self-start" onClick={() => void copyText(result, 'the result')}><Copy />{DETAILS.copy.copyResult}</Button>
          </>
        ) : <p className="text-xs text-muted-foreground">{running ? 'Still working. The result appears here when it finishes.' : 'No result recorded.'}</p>}
      </Section>
    </div>
  );
}

/** Ticket 757: the same diff as the context popover, as its own section. Hidden while the Labs switch is off. */
function SinceLastTurn({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const on = useLab(CONTEXT_CHANGES.labId).allows({ projectId });
  const client = useClient();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const [view, setView] = useState<ContextChangesView | null>(null);
  useEffect(() => {
    if (!on) { setView(null); return; }
    let live = true;
    client.call('session.contextChanges', { sessionId }).then(
      (r) => { if (live) setView(r); },
      () => { if (live) setView(null); },
    );
    return () => { live = false; };
  }, [client, on, sessionId]);
  if (!on || !view) return null;
  const cliName = kind && kind in CLI_FEATURES.names ? CLI_FEATURES.names[kind as keyof typeof CLI_FEATURES.names] : 'this agent';
  return <ContextChangesSection view={view} cliName={cliName} variant="details" />;
}

function ItemBody({ resolved, chat, root, timeline, title }: { resolved: Resolved; chat: string; root: string; timeline: ReturnType<typeof useChatTimeline>; title?: string }) {
  switch (resolved.kind) {
    case 'agent': return <AgentView item={resolved.item} chat={chat} />;
    case 'output': return <OutputView call={resolved.call} live={resolved.live} chat={chat} />;
    case 'diff': return <DiffItemView call={resolved.call} chat={chat} />;
    case 'plan': return <PlanView call={resolved.call} live={resolved.live} />;
    case 'todos': return <TodosView chat={chat} />;
    case 'file': {
      const here = { kind: 'file' as const, id: resolved.path };
      return <FileView path={resolved.path} root={root} timeline={timeline} {...(title ? { title } : {})}
        onStep={(to) => detailsMemory.swap(chat, here, { kind: 'file', id: to })} onClose={() => detailsMemory.close(chat, here)} />;
    }
    case 'reply': return <ReplyView id={resolved.id} title={resolved.title} text={resolved.text} />;
    case 'job': return <JobLogView key={resolved.taskId} chat={chat} taskId={resolved.taskId} />;
  }
}

/** The right panel's fifth tab. Nothing in it opens by itself; it shows what the user opened from a chip, for the chat in front. */
export function DetailsView({ projectId }: { projectId: string }) {
  const chat = useChatSessionId();
  // ticket 704: the Sub-agents board replaces the body while it is on (a click or ⌘K turned it on; nothing else does).
  const board = useSubagentBoard((s) => s.open);
  const project = useIdx((s) => s.projects[projectId]);
  const timeline = useChatTimeline(chat);
  const { level } = useChatDetailLevel(chat);
  const { details, closeItem, dismiss, go } = useDetails(chat);
  // ticket 239: "What the CLI loaded" replaces the body while it is on; per chat in front, off again when the chat changes.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const showLoaded = chat !== null && loadedFor === chat;
  // ticket 460 A2: the chat memory record view replaces the body the same way, behind Labs ▸ Chat memory record.
  const memoryLab = useLab(CHAT_MEMORY.labId);
  const memoryOn = memoryLab.allows({ projectId });
  // Kept in a small store, not here: the chat menu opens it too (a plain chat has nothing opened in Details to keep the pane up).
  const memoryFor = useMemoryShown((s) => s.chat);
  const setMemoryFor = useMemoryShown.getState().set;
  const showMemory = memoryOn && chat !== null && memoryFor === chat && !showLoaded;
  // Ticket 757 slice 3: Details ▸ Layers, behind Labs ▸ Context layers. Read only, project scope.
  const layersOn = useLab(CONTEXT_INTEL.labId).allows({ projectId });
  const [layersFor, setLayersFor] = useState<string | null>(null);
  const showLayers = layersOn && chat !== null && layersFor === chat && !showLoaded && !showMemory;
  // ticket 521: the chat's timeline replaces the body the same way, behind Labs ▸ Health panel and chat timeline.
  const timelineOn = useLab(HEALTH.labId).allows({ projectId });
  const [timelineFor, setTimelineFor] = useState<string | null>(null);
  const showTimeline = timelineOn && chat !== null && timelineFor === chat && !showLoaded && !showMemory && !showLayers;
  // What this chat was given. Not a lab: every chat can open it.
  const [givenFor, setGivenFor] = useState<string | null>(null);
  const showGiven = chat !== null && givenFor === chat && !showLoaded && !showMemory && !showLayers && !showTimeline;
  const started = useIdx((s) => (chat ? s.sessions[chat]?.providerSessionId !== undefined : false));
  // ticket 268: Follow agent. The running sub-agent that started last; the content switches to it, nothing else moves.
  const running = useMemo(() => agentItemsOf(timeline).filter((a) => agentState(a).state.glyph === 'working').at(-1), [timeline]);
  const runningId = running?.call.id ?? null;
  // ticket 268, 1338: Follow on: the running sub-agent opens as a tab and comes to the front. Off (or paused): nothing opens by itself.
  useEffect(() => {
    if (chat && runningId && details.follow && !details.paused) detailsMemory.followTo(chat, { kind: 'agent', id: runningId });
  }, [chat, runningId, details.follow, details.paused, details.active]);
  // ticket 1338: ⌘W with the pane in focus closes the tab in front, as in the Browser pane. The last one leaves the empty state; with none, the pane closes.
  const closeFront = useRef<() => Promise<'closed' | 'none'>>(async () => 'none');
  closeFront.current = async () => {
    const front = chat ? detailsMemory.get(chat).active : null;
    if (!chat || !front) return 'none';
    closeItem(front);
    return 'closed';
  };
  useEffect(() => registerPanelCloser('details', () => closeFront.current()), []);
  // ticket 1151: every hook runs before the no-chat return. A useMemo after it crashed the panel (React error 300/310) whenever the chat in
  // front went away or came back with Details mounted (New chat, a closed chat, a project switch), and the panel stayed on its error card.
  const active = details.active;
  const hasAgents = useMemo(() => agentItemsOf(timeline).length > 0, [timeline]);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreAnchor = useRef<HTMLSpanElement>(null);
  if (!chat) return board ? <div data-testid="details-panel" className="min-h-0 flex-1 overflow-y-auto"><SubagentBoard /></div> : <EmptyState icon={PanelRight} title={DETAILS.copy.empty} description={DETAILS.copy.emptyHint} />;
  const resolved = active ? resolveItem(timeline, active) : undefined;
  // The rarely used views sit under one menu; Follow stays on the bar.
  const showOnly = (which: 'loaded' | 'memory' | 'timeline'): void => {
    const on = (k: typeof which) => (which === k ? (showFor(k) ? null : chat) : null);
    setLoadedFor(on('loaded')); setMemoryFor(on('memory')); setTimelineFor(on('timeline')); setLayersFor(null); setGivenFor(null);
  };
  const showFor = (k: 'loaded' | 'memory' | 'timeline'): boolean => (k === 'loaded' ? showLoaded : k === 'memory' ? showMemory : showTimeline);
  const showGivenOnly = (): void => {
    setGivenFor(showGiven ? null : chat);
    setLoadedFor(null); setMemoryFor(null); setTimelineFor(null); setLayersFor(null);
  };
  const moreEntries: MenuEntry[] = moreOpen ? menuModel([
    { kind: 'item', id: 'given', label: APP_MEMORY.copy.givenTitle, icon: BookOpen, checked: showGiven, onSelect: showGivenOnly },
    { kind: 'item', id: 'loaded', label: CLI_LOADED.open, icon: Layers, checked: showLoaded, onSelect: () => showOnly('loaded') },
    ...(memoryOn ? [{ kind: 'item', id: 'memory', label: CHAT_MEMORY.copy.open, icon: BookOpen, checked: showMemory, onSelect: () => showOnly('memory') } satisfies MenuEntry] : []),
    ...(timelineOn ? [{ kind: 'item', id: 'timeline', label: HEALTH.copy.timelineOpen, icon: History, checked: showTimeline, onSelect: () => showOnly('timeline') } satisfies MenuEntry] : []),
  ]) : [];
  const onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return;
    if (!e.metaKey && !e.ctrlKey && e.altKey) {
      if (hit(e, K.back)) { e.preventDefault(); go(-1); }
      else if (hit(e, K.forward)) { e.preventDefault(); go(1); }
      else if (hit(e, K.follow)) { e.preventDefault(); detailsMemory.setFollow(chat, !details.follow); }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (hit(e, K.dismiss)) {
      // A menu or dialog that is open keeps its own Esc.
      if (useOverlayStore.getState().count > 0) return;
      e.preventDefault(); e.stopPropagation(); dismiss();
    } else if (hit(e, K.next)) { e.preventDefault(); detailsMemory.step(chat, 1); }
    else if (hit(e, K.prev)) { e.preventDefault(); detailsMemory.step(chat, -1); }
    else if (hit(e, K.close) && active) { e.preventDefault(); closeItem(active); requestAnimationFrame(() => focusDetailsHeader()); } // after the re-render: focus goes on to the new tab in front
  };
  return (
    <div data-testid="details-panel" onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <OpenedTabs chat={chat} items={timeline} root={project?.path ?? ''} tail={(closing) => (
        <>
          {hasAgents ? (
            <span data-strip-tail className="flex shrink-0">
              <Tooltip label={DETAILS.copy.followHint} keys={keysFor('details.follow')}>
                <Button size="sm" variant="quiet" aria-label={DETAILS.copy.follow} aria-pressed={details.follow} data-follow={details.follow || undefined} onClick={() => detailsMemory.setFollow(chat, !details.follow)}>{DETAILS.copy.followLabel}</Button>
              </Tooltip>
            </span>
          ) : null}
          <span ref={moreAnchor} data-strip-tail className="flex shrink-0">
            <Tooltip label={DETAILS.copy.more}>
              <IconButton label={DETAILS.copy.more} size="sm" variant="quiet" aria-haspopup="menu" aria-expanded={moreOpen} data-testid="details-more" onClick={() => setMoreOpen(true)}><MoreIcon /></IconButton>
            </Tooltip>
          </span>
          {moreOpen ? <DropdownMenu label={DETAILS.copy.more} entries={closing.length > 0 ? [...closing, { kind: 'separator', id: 'closing-sep' }, ...moreEntries] : moreEntries} anchorRef={moreAnchor} open onOpenChange={(o) => { if (!o) setMoreOpen(false); }} /> : null}
        </>
      )} />
      {details.follow ? (
        <div data-testid="follow-status" data-paused={details.paused || undefined} className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
          <Radio aria-hidden className={cn('size-icon-sm shrink-0', !details.paused && runningId && 'text-foreground')} />
          <span className="min-w-0 flex-1">{details.paused ? DETAILS.copy.followPaused : runningId ? DETAILS.copy.followOn : DETAILS.copy.followIdle}</span>
          {details.paused ? <Button size="sm" variant="quiet" onClick={() => detailsMemory.resumeFollow(chat)}>{DETAILS.copy.resumeFollow}</Button> : null}
        </div>
      ) : null}
      <AgentVersionLine sessionId={chat} />
      <div data-details-body className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <SinceLastTurn sessionId={chat} projectId={projectId} />
        <FoldScopeContext.Provider value={chat}>
          <DetailLevelContext.Provider value={level}>
            <ProjectRootContext.Provider value={project?.path ?? ''}>
              <ChatLinksProvider projectId={projectId} root={project?.path ?? ''}>
                {board ? <SubagentBoard />
                  : showGiven ? <GivenPanel sessionId={chat} started={started} />
                  : showLoaded ? <CliLoadedView sessionId={chat} />
                  : showMemory ? <MemoryView sessionId={chat} projectId={projectId} />
                  : showLayers ? <LayersView sessionId={chat} projectId={projectId} />
                  : showTimeline ? <TimelineView sessionId={chat} />
                  : !active ? <EmptyState variant="page" icon={PanelRight} title={DETAILS.copy.empty} description={DETAILS.copy.emptyHint} action={<BrowseFilesButton />} />
                  : resolved ? <ItemBody resolved={resolved} chat={chat} root={project?.path ?? ''} timeline={timeline} {...(active && details.pictures[active.id] !== undefined ? { title: DETAILS.copy.pictureName(details.pictures[active.id]!) } : {})} />
                  : <EmptyState variant="page" icon={PanelRight} title={DETAILS.copy.gone} description={DETAILS.copy.goneHint} />}
              </ChatLinksProvider>
            </ProjectRootContext.Provider>
          </DetailLevelContext.Provider>
        </FoldScopeContext.Provider>
      </div>
    </div>
  );
}

/** ticket 1247 r2: the empty Opened tab's one action: the project's files, where most things to read are. */
function BrowseFilesButton() {
  const actions = useActions();
  return <Button size="sm" variant="secondary" onClick={() => actions.openPanel('files', 'files')}>{PANEL_EMPTY.opened.action}</Button>;
}
