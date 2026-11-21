import { APP_MEMORY, CHAT_MEMORY, CLI_FEATURES, CLI_LOADED, CONTEXT_CHANGES, CONTEXT_INTEL, DETAILS, HEALTH, keysFor, PANEL_EMPTY, shortcutInfo } from '#config';
import { ArrowLeft, ArrowRight, Bot, BookOpen, FileText, ChevronLeft, ChevronRight, Copy, Ellipsis, History, Layers, PanelRight, Pin, PinOff, Radio, Square } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ChatLinksProvider } from '../chat/ChatLinks';
import { DetailLevelContext, useChatDetailLevel } from '../chat/detailLevel';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { ProjectRootContext } from '../chat/ToolStep';
import { Entry } from '../chat/WorkRow';
import { TimelineView } from './TimelineView';
import { copyText } from '../lib/clipboard';
import { basename } from '../lib/fileUrl';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { matchShortcut } from '../keys/shortcuts';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import type { ContextChangesView } from '../host/rpc';
import { useChatSessionId } from '../store/chatScope';
import { Button, EmptyState, IconButton, StatusGlyph, Tabs, Tooltip } from '../ui';
import { useOverlayStore } from '../ui/overlay';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';
import { FoldScopeContext } from '../ui/Fold';
import { type AgentItem, agentDurationMs, agentIdentity, agentResultText, agentState, agentStepCount, agentStepsLabel, agentTickMs, agentTokens } from './agentFacts';
import { type ItemRef, itemKey, sameItem } from './itemRef';
import { agentItemsOf, agentRef, itemsOfKind, resolveItem, useChatTimeline, type Resolved } from './useChatItems';
import { DiffItemView, OutputView, PlanView, TodosView } from './ItemViews';
import { FileView } from './FileView';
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

const K = {
  next: shortcutInfo('details.next').keys, prev: shortcutInfo('details.prev').keys,
  close: shortcutInfo('details.closeItem').keys, dismiss: shortcutInfo('details.dismiss').keys,
  back: shortcutInfo('details.back').keys, forward: shortcutInfo('details.forward').keys, follow: shortcutInfo('details.follow').keys,
};
const hit = (e: KeyboardEvent, keys: readonly string[]) => keys.some((k) => matchShortcut(e, k));
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** One tab's label and icon, from the transcript when it is loaded. */
function tabInfo(items: ReturnType<typeof useChatTimeline>, ref: ItemRef, root: string): { label: string; Icon: typeof Bot } {
  const r = resolveItem(items, ref);
  if (!r) return { label: ref.kind, Icon: Bot };
  if (r.kind === 'agent') {
    const { type, description } = agentIdentity(r.item);
    return { label: description ? `${type} \u00b7 ${description}` : type, Icon: Bot };
  }
  if (r.kind === 'todos') return { label: DETAILS.copy.kindLabel.todos!, Icon: toolIcon(DETAILS.todoTool) };
  if (r.kind === 'file') return { label: r.path.split('/').pop() ?? r.path, Icon: FileText };
  if (r.kind === 'plan') return { label: DETAILS.copy.kindLabel.plan!, Icon: toolIcon(DETAILS.planTool) };
  if (r.kind === 'diff') {
    const path = str(r.call.input, 'file_path') ?? str(r.call.input, 'notebook_path') ?? r.call.name;
    return { label: `${DETAILS.copy.kindLabel.diff} \u00b7 ${projectRelative(root, path)}`, Icon: toolIcon(r.call.name) };
  }
  return { label: `${toolTitle(r.call.name, r.call.input)} \u00b7 ${toolSummary(r.call.name, r.call.input, (p) => projectRelative(root, p))}`.slice(0, DETAILS.tabLabelMaxChars), Icon: toolIcon(r.call.name) };
}

function ItemTabs({ chat, items, root }: { chat: string; items: ReturnType<typeof useChatTimeline>; root: string }) {
  const { details, closeItem } = useDetails(chat);
  const tabs = detailsMemory.tabs(chat).filter((ref) => resolveItem(items, ref));
  if (tabs.length === 0) return null;
  const activeKey = details.active && tabs.some((t) => sameItem(t, details.active)) ? itemKey(details.active) : itemKey(tabs[0]!);
  return (
    <div className="shrink-0 border-b border-border px-2 py-1">
      <Tabs label="Open items" variant="underline" idBase="details" value={activeKey} onValueChange={(key) => { const ref = tabs.find((t) => itemKey(t) === key); if (ref) detailsMemory.activate(chat, ref); }}
        onClose={(key) => { const ref = tabs.find((t) => itemKey(t) === key); if (ref) closeItem(ref); }}
        closeLabel={(t) => `${DETAILS.copy.closeItem}: ${t.label}`}
        items={tabs.map((ref) => {
          const pinned = details.pinned.some((p) => sameItem(p, ref));
          const { label, Icon } = tabInfo(items, ref, root);
          const key = itemKey(ref);
          return {
            value: key, label, icon: Icon, className: 'max-w-details-tab',
            // A kept tab's name is already visible. Only a preview tab has hover text, and it says how to keep it.
            ...(pinned ? {} : { title: `${label}\n${DETAILS.copy.previewHint}` }),
            onDoubleClick: () => detailsMemory.pin(chat, ref),
            attrs: { 'data-details-tab': key, ...(pinned ? { 'data-pinned': 'true' } : {}) },
          };
        })} />
    </div>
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

function ItemBody({ resolved, chat, root, timeline }: { resolved: Resolved; chat: string; root: string; timeline: ReturnType<typeof useChatTimeline> }) {
  switch (resolved.kind) {
    case 'agent': return <AgentView item={resolved.item} chat={chat} />;
    case 'output': return <OutputView call={resolved.call} live={resolved.live} chat={chat} />;
    case 'diff': return <DiffItemView call={resolved.call} chat={chat} />;
    case 'plan': return <PlanView call={resolved.call} live={resolved.live} />;
    case 'todos': return <TodosView chat={chat} />;
    case 'file': return <FileView key={resolved.path} path={resolved.path} root={root} timeline={timeline} />;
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
  // What the agent loaded replaces the body while it is on; per chat in front, off again when the chat changes.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const showLoaded = chat !== null && loadedFor === chat;
  // ticket 460 A2: the chat memory record view replaces the body the same way, behind Labs ▸ Chat memory record.
  const memoryLab = useLab(CHAT_MEMORY.labId);
  const memoryOn = memoryLab.allows({ projectId });
  const [memoryFor, setMemoryFor] = useState<string | null>(null);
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
  useEffect(() => {
    if (chat && runningId && details.follow && !details.paused) detailsMemory.followTo(chat, { kind: 'agent', id: runningId });
  }, [chat, runningId, details.follow, details.paused, details.active]);
  const messagesReady = useIdx((s) => (chat ? s.messages[chat] !== undefined : false));
  useEffect(() => {
    if (!chat || !messagesReady) return;
    for (const ref of [...detailsMemory.tabs(chat)]) {
      if (!resolveItem(timeline, ref)) detailsMemory.close(chat, ref);
    }
  }, [chat, messagesReady, timeline]);
  // ticket 1151: every hook runs before the no-chat return. A useMemo after it crashed the panel (React error 300/310) whenever the chat in
  // front went away or came back with Details mounted (New chat, a closed chat, a project switch), and the panel stayed on its error card.
  const active = details.active;
  const same = useMemo(() => (active ? itemsOfKind(timeline, active.kind, project?.path ?? '') : []), [timeline, active, project?.path]);
  const hasAgents = useMemo(() => agentItemsOf(timeline).length > 0, [timeline]);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreAnchor = useRef<HTMLSpanElement>(null);
  if (!chat) return board ? <div data-testid="details-panel" className="min-h-0 flex-1 overflow-y-auto"><SubagentBoard /></div> : <EmptyState icon={PanelRight} title={DETAILS.copy.empty} description={DETAILS.copy.emptyHint} />;
  const resolved = active ? resolveItem(timeline, active) : undefined;
  const at = active ? same.findIndex((a) => sameItem(a, active)) : -1;
  const step = (d: 1 | -1) => {
    const next = same[at < 0 ? (d === 1 ? 0 : same.length - 1) : at + d];
    if (next) { detailsMemory.open(chat, next); focusDetailsHeader(); }
  };
  const hasHistory = detailsMemory.canGo(chat, -1) || detailsMemory.canGo(chat, 1);
  const pinned = !!active && details.pinned.some((p) => sameItem(p, active));
  // The rarely used views and the pin sit under one menu; Follow stays on the bar.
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
    ...(active ? [{ kind: 'item', id: 'pin', label: pinned ? DETAILS.copy.unpinTab : DETAILS.copy.pinTab, icon: pinned ? PinOff : Pin, onSelect: () => (pinned ? detailsMemory.unpin(chat, active) : detailsMemory.pin(chat, active)) } satisfies MenuEntry] : []),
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
    } else if (hit(e, K.next)) { e.preventDefault(); step(1); }
    else if (hit(e, K.prev)) { e.preventDefault(); step(-1); }
    else if (hit(e, K.close) && active) { e.preventDefault(); closeItem(active); }
  };
  return (
    <div data-testid="details-panel" onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-row-slim shrink-0 flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-border px-2 py-0.5">
        {same.length > 1 ? (
          <Tooltip label={DETAILS.copy.previousOf(active?.kind ?? 'agent')} keys={keysFor('details.prev')}>
            <IconButton label={DETAILS.copy.previousOf(active?.kind ?? 'agent')} size="sm" variant="quiet" disabled={at <= 0 && at !== -1} onClick={() => step(-1)}><ChevronLeft /></IconButton>
          </Tooltip>
        ) : null}
        <h2 data-details-header tabIndex={-1} className="min-w-0 truncate header-title focus-ring">
          {active && resolved ? (active.kind === 'file' ? basename(active.id) : DETAILS.copy.itemTitle(active.kind, at, same.length)) : null}
        </h2>
        {same.length > 1 ? (
          <Tooltip label={DETAILS.copy.nextOf(active?.kind ?? 'agent')} keys={keysFor('details.next')}>
            <IconButton label={DETAILS.copy.nextOf(active?.kind ?? 'agent')} size="sm" variant="quiet" disabled={at >= same.length - 1} onClick={() => step(1)}><ChevronRight /></IconButton>
          </Tooltip>
        ) : null}
        {active ? <span className="flex-1" /> : null}
        {hasHistory ? (
          <>
            <Tooltip label={DETAILS.copy.back} keys={keysFor('details.back')}>
              <IconButton label={DETAILS.copy.back} size="sm" variant="quiet" disabled={!detailsMemory.canGo(chat, -1)} onClick={() => go(-1)}><ArrowLeft /></IconButton>
            </Tooltip>
            <Tooltip label={DETAILS.copy.forward} keys={keysFor('details.forward')}>
              <IconButton label={DETAILS.copy.forward} size="sm" variant="quiet" disabled={!detailsMemory.canGo(chat, 1)} onClick={() => go(1)}><ArrowRight /></IconButton>
            </Tooltip>
          </>
        ) : null}
        {hasAgents ? (
          <Tooltip label={DETAILS.copy.followHint} keys={keysFor('details.follow')}>
            <Button size="sm" variant="quiet" aria-label={DETAILS.copy.follow} aria-pressed={details.follow} data-follow={details.follow || undefined} onClick={() => detailsMemory.setFollow(chat, !details.follow)}>{DETAILS.copy.followLabel}</Button>
          </Tooltip>
        ) : null}
        <span ref={moreAnchor}>
          <Tooltip label={DETAILS.copy.more}>
            <IconButton label={DETAILS.copy.more} size="sm" variant="quiet" aria-haspopup="menu" aria-expanded={moreOpen} data-testid="details-more" onClick={() => setMoreOpen(true)}><Ellipsis /></IconButton>
          </Tooltip>
        </span>
        {moreOpen ? <DropdownMenu label={DETAILS.copy.more} entries={moreEntries} anchorRef={moreAnchor} open onOpenChange={(o) => { if (!o) setMoreOpen(false); }} /> : null}
      </div>
      {details.follow ? (
        <div data-testid="follow-status" data-paused={details.paused || undefined} className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
          <Radio aria-hidden className={cn('size-icon-sm shrink-0', !details.paused && runningId && 'text-foreground')} />
          <span className="min-w-0 flex-1">{details.paused ? DETAILS.copy.followPaused : runningId ? DETAILS.copy.followOn : DETAILS.copy.followIdle}</span>
          {details.paused ? <Button size="sm" variant="quiet" onClick={() => detailsMemory.resumeFollow(chat)}>{DETAILS.copy.resumeFollow}</Button> : null}
        </div>
      ) : null}
      <ItemTabs chat={chat} items={timeline} root={project?.path ?? ''} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
                  : resolved ? <ItemBody resolved={resolved} chat={chat} root={project?.path ?? ''} timeline={timeline} />
                  : null}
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
  return <Button size="sm" variant="secondary" onClick={() => actions.openPanel('files')}>{PANEL_EMPTY.opened.action}</Button>;
}
