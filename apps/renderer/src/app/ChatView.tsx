import { ReviewBar } from '../work/ReviewBar';
import { useReviewLanding } from '../work/useReviewLanding';
import { asideChunk, quoteChunk } from './lazySurfaces';
import { FOLDER_DROP, RENDERER } from '#config';
import { runFoldAllInRegion } from '../store/foldRegions';
import { countArrivals, JumpToLatest, useFollowLatest } from '../chat/JumpToLatest';
import { jumpPrompt } from '../chat/promptJump';
import { PromptRail } from '../chat/PromptRail';
import { usePrependOnly } from '../chat/useHistoryPaging';
import { fullHistory } from '../store/hydrate';
import { scrollMemory } from '../store/restoreMemory';
import { SessionHeader } from '../chat/SessionHeader';
import { LimitBanner } from '../chat/ChatStatus';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotChat, slotChatKey, SlotItem, SlotLines } from '../chat/slot/Slot';
import { LiveAboveBox } from '../chat/LiveStatusLine';
import { NextWaitingRow } from '../approval/NextWaitingRow';
import { IdleLine } from '../chat/IdleLine';
import { lastAnswerMarkdown, transcriptMarkdown } from '../chat/transcriptMarkdown';
import { runLastShell } from '../chat/RunShell';
import { assistantName, copySessionMarkdown, useSessionCopyPrefs } from '../chat/copySession';
import { useShortcuts } from '../keys/shortcuts';
import { cycleChatWidth, useChatWidthFrame, useReadingWidth } from '../lib/readingWidth';
import { cycleChatDetailLevel, setAllFolds } from '../chat/detailLevel';
import { buildTimeline } from '../chat/timeline';
import { copyText } from '../lib/clipboard';
import { useWindowDrag } from '../lib/dropModel';
import { useSessionActions } from '../store/sessionActions';
import { Transcript } from '../chat/Transcript';
import { OutgoingRows } from '../chat/OutgoingRows';
import { Composer } from '../composer/Composer';
import { askAside } from '../aside/ask';
import { useAside } from '../aside/store';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { HomeHero } from '../home/HomeHero';

import { NewChatHeading } from '../newchat/NewChatHeading';
import { SurfaceSwitch } from '../composer/SurfaceSwitch';
import { ChatSuggestions } from '../newchat/ChatSuggestions';
import { NewChatDeck } from '../newchat/NewChatDeck';
import { TicketStart } from '../newchat/TicketStart';
import { poppedSession } from '../store/selectors';
import { useChatFocused, useChatScope, useChatSessionId } from '../store/chatScope';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { type DragEvent, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { RewindPanel } from '../rewind/RewindPanel';
import { useRewind } from '../rewind/rewindStore';
import { FindBar } from '../chat/FindBar';
import { ErrorBoundary } from './ErrorBoundary';
import { OtherFileAskBar } from '../settings/OtherFiles';
import { NewChatHero } from './NewChatHero';
import { markWorking } from '../startfailure/failedStarts';
import { TerminalDraftStart, useIsTerminalDraft } from './TerminalDraftStart';
import { preload } from '../host/preload';
import { pathsFromFiles } from '../composer/attachments';
import { useEmptyChat } from './useEmptyChat';
import { useSwipeHistory } from '../chat/useHistoryNav';
import { DockFlip, useExitHold } from './useDockFlip';
import { ChatTerminal, useChatTerminalTab } from '../chat/ChatTerminal';
import { focusedTerminalView } from '../terminal';
import { focusedFilesPanel } from '../files/filesFocus';
import { AntigravityChat, AntigravityStart, useIsAntigravityChat, useIsAntigravityDraft } from '../antigravity/AntigravityChat';
import { useOpenTryFor } from '../compare/tryHide';
import { TryPage } from '../compare/TryPage';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { AGENT_CHOICE_LABEL, ARCHIVE_KEY_HOLD_MS } from '@idx/protocol/config';
import { MasterChatContext } from '../master/MasterChatContext';
import { MasterDigest } from '../master/MasterDigest';
import { MasterWorkerAsks } from '../master/MasterWorkerAsks';
import { useMasterHere } from '../master/useMaster';
import { mayMoveFocus } from '../ui/focusPolicy';

/** ticket 1887: loaded on the first side question. */
const AsideCard = lazy(asideChunk.page((m) => m.default));
/** Loaded with the first chat that shows text: nothing to quote before that, and the first window's script has a size budget. */
const QuoteSelection = lazy(quoteChunk.page((m) => m.QuoteSelection));

/** Ticket 2005: archiving goes on to the neighbour chat, so a key held down (the menu repeats it) must not walk down the list, archiving and stopping each one. */
let archiveKeyAt = 0;
function archiveKeyHeld(): boolean {
  const last = archiveKeyAt;
  archiveKeyAt = Date.now();
  return archiveKeyAt - last < ARCHIVE_KEY_HOLD_MS;
}

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const openTryId = useOpenTryFor(projectId);
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const sessionId = useChatSessionId();
  // ticket 217: in a chat column only the focused one owns the window keys (else Fork would run once per column).
  const focused = useChatFocused();
  const multi = (useChatScope()?.columns ?? 1) > 1;
  const inViewWindow = useIdx((s) => s.windowKind === 'view');
  const empty = useEmptyChat(sessionId);
  const actions = useActions();
  const masterHere = useMasterHere(); // ticket 1587: this chat (or its draft) is the project's master chat
  const scroller = useRef<HTMLDivElement>(null);
  const chatRoot = useRef<HTMLDivElement>(null);
  const widthFrame = useChatWidthFrame();
  // ticket 697: a two-finger sideways swipe on the chat area goes Back / Forward (the same trail as ⌘[ / ⌘]).
  useSwipeHistory(chatRoot);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const sessionTitle = useIdx((s) => (sessionId ? s.sessions[sessionId]?.title ?? '' : ''));
  // A history page prepended on scroll-up is not new output: it never lights the Latest pill.
  const olderOnly = usePrependOnly(messages);
  // Polish A: each chat reopens where it was left (this run and after a relaunch).
  const firstPageIn = useIdx((s) => (sessionId ? s.messagesLoad[sessionId]?.status === 'ready' : false));
  // The jump control counts what arrived since the reader scrolled away: their messages and the agent's replies (not each step).
  const arrivals = useMemo(() => countArrivals(messages), [messages]);
  const follow = useFollowLatest(scroller, [messages, pending, empty, firstPageIn], sessionId, working, olderOnly, { store: scrollMemory, ready: firstPageIn }, arrivals);
  useReviewLanding(scroller, sessionId, firstPageIn);
  // Sending a message (typed, queued, or sent now) from the composer takes the reader to the bottom, like the CLI: it never leaves them reading old output with their own message below the fold.
  useEffect(() => {
    const on = (e: Event) => { if (sessionId && (e as CustomEvent<string>).detail === sessionId) follow.jump(); };
    window.addEventListener(RENDERER.ownSendEvent, on);
    return () => window.removeEventListener(RENDERER.ownSendEvent, on);
  }, [sessionId, follow.jump]);
  const client = useClient();
  const store = useIdxStore();
  const sa = useSessionActions();
  // Session keys from the shortcut table (⌘⇧D/C/M/L); rename (⌘⇧E) is bound by the session header.
  useShortcuts({
    'chat.sideQuestion': () => { askAside(client, store.getState(), sessionId ?? null); },
    'session.fork': () => { if (sessionId) void sa.forkSession(sessionId); },
    'session.archive': () => { if (sessionId && !archiveKeyHeld()) void sa.archiveSession(sessionId); },
    'answer.copy': () => {
      const md = lastAnswerMarkdown(messages);
      if (md) void copyText(md, 'Answer');
    },
    // ticket 541: ⌥⌘R runs the last shell block of the last answer (the block's own confirm still applies).
    'shell.runLast': () => { if (sessionId) runLastShell(projectId, lastAnswerMarkdown(messages)); },
    'session.copyTranscript': () => {
      if (sessionId) void fullHistory(client, store, sessionId).then((all) => copyText(transcriptMarkdown(sessionTitle || 'Chat', all, assistantName(store.getState(), sessionId)), 'Transcript'));
    },
    // ticket 304: ⌥⌘O copies the whole session as Markdown (the menu offers the other choices).
    'session.copyMarkdown': () => {
      if (sessionId && !agyChat) void copySessionMarkdown({ client, store, sessionId, title: sessionTitle || 'Chat' }, { kind: 'whole' }, useSessionCopyPrefs.getState().tools);
    },
    'transcript.jumpLatest': () => follow.jump(),
    // ticket 356: your own prompts, one by one (past the last one: the end of the chat and following again).
    'transcript.prevPrompt': () => { if (scroller.current && sessionId) jumpPrompt(scroller.current, -1); },
    'transcript.nextPrompt': () => { if (scroller.current && sessionId && jumpPrompt(scroller.current, 1) === 'bottom') follow.jump(); },
    // ticket 231: ⌃⌘W steps the chat width for this project (the width button's menu picks one).
    'chat.width': () => { cycleChatWidth(projectId); },
    // ticket 247: Detail level (⌥⌘L) and Expand / Collapse all steps (⌥⌘E, ⇧⌥⌘E) for this chat.
    'detail.cycle': () => { if (sessionId) cycleChatDetailLevel(sessionId); },
    'folds.expandAll': () => { if (runFoldAllInRegion(true)) return; if (sessionId) setAllFolds(sessionId, buildTimeline(messages, working), true); },
    'folds.collapseAll': () => { if (runFoldAllInRegion(false)) return; if (sessionId) setAllFolds(sessionId, buildTimeline(messages, working), false); },
    // ⌘F again while open re-focuses the field (the bar remounts on the nonce).
    'transcript.find': () => { if (sessionId && !empty && !focusedTerminalView() && !focusedFilesPanel()) setFind((n) => n + 1); }, // ticket 315: in a terminal, ⌘F finds in the terminal
  }, focused);
  const [find, setFind] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  useEffect(() => { setFindOpen(find > 0); }, [find]);
  useEffect(() => { setFindOpen(false); }, [sessionId]);
  // ticket 227: the Rewind panel belongs to the chat it was opened on; leaving the chat closes it.
  useEffect(() => () => { if (useRewind.getState().sessionId === sessionId) useRewind.getState().close(); }, [sessionId]);
  // ticket 456 New chat page: no project in front of this window. The composer alone, with an "In:" row; the cursor waits in the composer.
  const home = !projectId;
  // ticket 663: a draft's first message is on screen at once (docked, like a chat) while its chat is created and its CLI starts.
  const draftOutKey = sessionId ? null : projectId ?? '';
  const draftSending = useIdx((s) => draftOutKey !== null && (s.outgoing[draftOutKey]?.length ?? 0) > 0);
  // ticket 643: with chat columns only the focused column asks (one question on screen, not one per column).
  const askHere = !!projectId && (focused || !multi);
  useEffect(() => { if (home && mayMoveFocus()) actions.focusComposer(); }, [home, actions]);
  // Only a chat with nothing in it centres the box. A thread, even one turn, keeps the box on the floor
  // so the header stays a header and the reply is not floating in the middle of the window.
  // ticket 1177: the message on its way keeps the box docked after the chat exists too (its row is still outgoing, under the draft's key or the chat's), so the box docks once, not twice.
  const sendingHere = useIdx((s) => (s.outgoing[sessionId ?? '']?.length ?? 0) > 0 || (s.outgoing[projectId ?? '']?.length ?? 0) > 0);
  // ticket 1259: only a new chat (no chat yet) centres the box under the greeting; an opened chat with no messages keeps its header and the box on the floor.
  const centred = (home || (empty && !sessionId)) && !draftSending && !sendingHere;
  // A short exchange sits on the composer. A long one keeps the reading column at the top.
  const hug = useIdx((st) => {
    if (!sessionId || centred) return false;
    const n = st.messages[sessionId]?.length ?? 0;
    return n > 0 && n <= 6;
  });
  // Polish A: docking moves the composer with a transform (no layout shift), not an animated flex-grow (<DockFlip> below).
  const composerSlot = useRef<HTMLDivElement>(null);
  const asideOpen = useAside((s) => sessionId !== null && sessionId !== undefined && s.chats[sessionId] !== undefined);
  // ticket 1949: the one slot above the message box, and its chat.
  const slot = slotChatKey(sessionId ?? null, projectId);
  const rewinding = useRewind((s) => sessionId !== null && sessionId !== undefined && s.sessionId === sessionId);
  // ticket 7: the chat is popped out into its own window: it lives there (composer, approvals), not here.
  const popped = useIdx((s) => (projectId ? poppedSession(s, projectId, sessionId) : null));
  // ticket 115: a chat shown as its terminal: the real `claude` CLI takes the transcript's and composer's place.
  const chatTerm = useChatTerminalTab(projectId, sessionId);
  // ticket 275: an Antigravity chat is the real agy in a terminal (no transcript, no composer); its draft has a Start button instead.
  const agyChat = useIsAntigravityChat(sessionId);
  const agyDraft = useIsAntigravityDraft(sessionId);
  const termDraft = useIsTerminalDraft(sessionId) && !home;
  const introBox = useRef<HTMLDivElement>(null);
  // ticket 1259 (large display): a terminal or Antigravity draft keeps the greeting too, so its start card sits in the same composition as the box.
  const intro = useExitHold(centred && !sessionId, introBox);
  // ticket 531: a chat that has really answered is the account New chat falls back to after a failed start.
  const answered = useIdx((st) => { const x = sessionId ? st.sessions[sessionId] : undefined; return x !== undefined && x.status !== 'error' && (st.messages[x.id] ?? []).some((m) => m.role === 'assistant'); });
  const answeredProfile = useIdx((st) => (sessionId ? st.sessions[sessionId]?.profileId : undefined));
  const answeredMode = useIdx((st) => (sessionId ? st.sessions[sessionId]?.permissionMode : undefined));
  useEffect(() => { if (answered && sessionId && answeredProfile) markWorking({ sessionId, profileId: answeredProfile, surface: 'chat', mode: answeredMode ?? null }); }, [answered, sessionId, answeredProfile, answeredMode]);
  // Drop zone: files dropped anywhere on the chat column attach to the composer (the composer's own slab handles
  // drops on itself). Depth counter, because dragenter/leave fire for every child crossed.
  const [dragDepth, setDragDepth] = useState(0);
  // ticket 390: while the window shows its one "drop a folder" highlight, this zone's own steps aside.
  const windowFolderish = useWindowDrag((s) => s.folderish);
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragDepth(0);
    void pathsFromFiles(Array.from(e.dataTransfer.files), preload(), 'drop').then(({ paths, skipped }) => {
      if (paths.length > 0 || skipped > 0) actions.attachToComposer(paths, skipped);
    });
  };
  // One tree for the New chat page, an empty chat and a chat, so the Composer keeps its draft, attachments and focus when
  // it docks (Home → the new sandbox's transcript too): centred, the space below it grows as much as the
  // space above; a chat docks it. On Home the space below holds the recents.
  if (openTryId) return <div data-placement="dock" className="relative flex min-h-0 flex-1 flex-col"><TryPage runId={openTryId} /></div>;
  if (popped) return <div className="flex min-h-0 flex-1 flex-col"><PoppedOutStub view={popped} /></div>;
  if (agyChat && projectId && sessionId) {
    return (
      <SlotChat.Provider value={slot}>
        <div data-placement="dock" className="relative flex min-h-0 flex-1 flex-col">
          {inViewWindow ? null : <SessionHeader />}
          {askHere ? <OtherFileAskBar projectId={projectId} /> : null}
          <div data-flip-deep="left" className="flex min-h-0 flex-1 flex-col"><AntigravityChat projectId={projectId} sessionId={sessionId} /></div>
        </div>
      </SlotChat.Provider>
    );
  }
  if (chatTerm && projectId) {
    return (
      <SlotChat.Provider value={slot}>
        <div data-placement="dock" className="relative flex min-h-0 flex-1 flex-col">
          {inViewWindow ? null : <SessionHeader />}
          {askHere ? <OtherFileAskBar projectId={projectId} /> : null}
          <div data-flip-deep="left" className="flex min-h-0 flex-1 flex-col"><ChatTerminal projectId={projectId} tab={chatTerm} /></div>
          <SlotLines chat={slot} />
          {sessionId ? <div className="pt-2"><ReviewBar sessionId={sessionId} /></div> : null}
        </div>
      </SlotChat.Provider>
    );
  }
  return (
    <SlotChat.Provider value={slot}>
    {/* `@container`: the reading width (`max-w-chat-fluid`) is a share of this column, not of the window. */}
    <div ref={chatRoot} data-placement={centred ? 'center' : 'dock'} data-new-chat-page={(home || (centred && !sessionId)) || undefined} data-chat-width={widthFrame.drawn} style={widthFrame.style} className="@container relative flex min-h-0 flex-1 flex-col" {...{ [FOLDER_DROP.ownerAttr]: 'chat' }}
      onDragEnter={(e) => { if (hasFiles(e)) setDragDepth((d) => d + 1); }}
      onDragLeave={(e) => { if (hasFiles(e)) setDragDepth((d) => Math.max(0, d - 1)); }}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={onDrop}
      // The composer slab handles its own drops (and stops them); capture still clears this zone.
      onDropCapture={() => setDragDepth(0)} onDragEndCapture={() => setDragDepth(0)}>
      {dragDepth > 0 && !windowFolderish ? (
        <div data-testid="chat-drop-zone" aria-hidden className="pointer-events-none absolute inset-2 layer-overlay flex items-center justify-center rounded-lg border-2 border-dashed border-ring/60 bg-background/70 text-sm font-medium text-foreground">
          Drop files or images to attach
        </div>
      ) : null}
      {/* A popped-out chat shows this row in its title bar (ViewWindow), not twice. */}
      {/* ticket 793: an empty chat that already exists still has its header (title, menu). Home and a draft do not. */}
      {/* ticket 2029: in columns every column has its header, a new chat too. */}
      {inViewWindow || (centred && !sessionId && !multi) ? null : <SessionHeader />}
      <div className={cn('group/thread relative flex min-h-0 flex-col', (home && !draftSending) || (centred && !sessionId) ? 'flex-initial' : 'flex-1 basis-0')}>
        {!centred && findOpen ? <FindBar key={find} scope={scroller} version={messages} sessionId={sessionId} onClose={() => { setFindOpen(false); actions.focusComposer(); }} /> : null}
        {sessionId && !centred ? <Suspense fallback={null}><QuoteSelection scroller={scroller} sessionId={sessionId} focused={focused} /></Suspense> : null}
        <div ref={scroller} data-transcript-scroller
          className={cn('min-h-0 overflow-y-auto [overflow-anchor:none]', (home && !draftSending) || (centred && !sessionId) ? 'flex-initial' : 'flex-1 basis-0', // ticket 1880: `safe`: a short exchange taller than the window starts at the top and scrolls; plain `justify-end` pushed its beginning above the top, out of reach.
            (centred || hug) && 'flex flex-col justify-end-safe')}>
          {draftSending && draftOutKey !== null ? <DraftOutgoing outKey={draftOutKey} /> : home ? <HomeHero /> : empty && sessionId ? <NewChatHero project={project} /> : empty ? <HomeHero inProject /> : <ErrorBoundary label="The transcript"><MasterChatContext.Provider value={masterHere.master}><Transcript sessionId={sessionId} /></MasterChatContext.Provider></ErrorBoundary>}
          {/* ticket 1655: the transcript ends in a soft fade, never a hard cut. It is sticky at the scroller's bottom and takes no height; the transcript's own pb-6 equals it, so the last line is never under it. */}
          {!centred && sessionId && !empty ? <div aria-hidden data-transcript-fade className="pointer-events-none sticky bottom-0 -mt-6 h-6 shrink-0 bg-linear-to-t from-background to-transparent" /> : null}
          </div>
          {/* ticket 1587 slice 6: what reached the master (one digest card per burst), in a strip above the message box so it never changes the transcript's scroll; display only. */}
          {masterHere.master && !masterHere.draft && sessionId && projectId && !empty ? <ErrorBoundary label="What reached you"><MasterDigest sessionId={sessionId} projectId={projectId} /></ErrorBoundary> : null}
          {/* ticket 1587 (hand-off): a Worker's question or approval, answered here by the person, labelled with the Worker and its work item. */}
          {masterHere.master && !masterHere.draft && sessionId && projectId && !empty ? <ErrorBoundary label="Helper questions"><MasterWorkerAsks sessionId={sessionId} projectId={projectId} /></ErrorBoundary> : null}
          {!centred && follow.showJump ? <JumpToLatest onJump={follow.jump} count={follow.newCount} /> : null}
        </div>
        {!centred && sessionId && !empty ? <PromptRail scroller={scroller} sessionId={sessionId} /> : null}
      {!centred && sessionId ? <RewindPanel sessionId={sessionId} boundary={chatRoot} /> : null}
      {!centred && sessionId ? <LimitBanner sessionId={sessionId} /> : null}
      {/* The rewind panel floats; while it is open it has the slot, and what waits there is a line. */}
      {!centred && rewinding ? <SlotItem rank="opened" order={1} line={CALM_SCREEN.slot.rewind} /> : null}
      {/* ticket 643: the quiet-files question sits in the flow above the message box of a chat in its project, never over other UI. */}
      {askHere ? <OtherFileAskBar projectId={projectId} /> : null}
      {/* ticket 1162: where the chat goes sits directly above the message box: the project chip here, the "In:" row on Home. */}
      {intro.mounted ? (
        // ticket 1177 (1b-25): when the first message goes, the heading and the In row fade out (exit 120, ease in) where they stood, out of the flow, while the box slides down.
        <div ref={introBox} data-new-chat-intro data-flip-deep data-leaving={intro.leaving || undefined} style={intro.leaving ? { top: intro.top } : undefined}
          className={cn(intro.leaving && 'pointer-events-none absolute inset-x-0 animate-[idx-fade-out_var(--idx-motion-exit)_var(--ease-exit)_forwards] motion-reduce:animate-none')}>
          <NewChatHeading end={agyDraft ? undefined : <SurfaceSwitch />} />
        </div>
      ) : null}
      {/* ticket 1587: only Claude can have its edit and shell tools taken away; on another agent the master is only asked, and the box says so. */}
      {masterHere.master && masterHere.kind !== null && masterHere.kind !== 'claude' ? (
        <p data-master-notice role="note" className="px-gutter pb-1 text-xs text-muted-foreground">{MASTER_CHAT.master.copy.notEnforced((AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[masterHere.kind] ?? masterHere.kind, masterHere.all ? MASTER_CHAT.appMaster.title : undefined)}</p>
      ) : null}
      <div ref={composerSlot} data-testid="composer-slot" data-flip-deep className={cn(!centred && 'mt-auto shrink-0', !centred && sessionId && 'pt-6')}>
        {asideOpen && sessionId ? <SlotItem rank="opened" line={CALM_SCREEN.slot.side}><Suspense fallback={null}><AsideCard key={`aside-${sessionId}`} sessionId={sessionId} /></Suspense></SlotItem> : null}
        {!centred && sessionId ? <ReviewBar sessionId={sessionId} /> : null}
        {!centred && sessionId ? <NextWaitingRow key={`next-${sessionId}`} sessionId={sessionId} /> : null}
        {!centred && sessionId ? <IdleLine key={`idle-${sessionId}`} sessionId={sessionId} away={follow.away} /> : null}
        {!centred && sessionId ? <LiveAboveBox key={`live-${sessionId}`} sessionId={sessionId} /> : null}
        {termDraft ? <TerminalDraftStart /> : agyDraft ? <AntigravityStart /> : <Composer />}
      </div>
      {/* R2-16: the one-time "Start new chats in Run without asking?" offer is gone from this screen; the choice lives in Settings ▸ Trust ▸ New chats start in. */}
      {/* ticket 705 O2: a draft (New chat, or a new chat in a project) suggests a matching recent chat; never in a chat. */}
      {/* ticket 1259 (large display): under the box (or a terminal CLI's start card), what needs you and the recent chats, on Home too. */}
      {centred && !sessionId ? (
        <div data-flip-deep className="shrink-0">
          {!termDraft && !agyDraft ? <TicketStart /> : null}
          {!termDraft && !agyDraft ? <ChatSuggestions /> : null}
          <NewChatDeck />
        </div>
      ) : null}
      <DockFlip target={composerSlot} centred={centred} />
      <div data-testid="chat-below" aria-hidden={home ? undefined : true}
        className={cn('min-h-0 basis-0', centred ? 'grow' : 'grow-0')} />
    </div>
    </SlotChat.Provider>
  );
}

/** ticket 663: the first message of a New chat, in the transcript's column, until the chat exists and takes it over. */
function DraftOutgoing({ outKey }: { outKey: string }) {
  const width = useReadingWidth();
  return (
    <div role="log" aria-label="Transcript" className={cn('mx-auto flex w-full flex-col gap-transcript px-gutter pb-6 pt-6', width)}>
      <OutgoingRows outKey={outKey} sessionId={null} />
    </div>
  );
}
