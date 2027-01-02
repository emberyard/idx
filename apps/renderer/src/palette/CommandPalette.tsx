import { arrangeRows } from '../app/arrangeRows';
import { cn } from '../lib/cn';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import { ACTION_COPY, CHAT_LINK, chatReferenceText, ALL_CHATS, ATTENTION_STATE, CLI_MARK, GLOSSARY, LIBRARY, OUTSIDE_CHATS, OUTPUTS, parseSearchQuery, revealInFolderLabel, splitLabelFilters, labelsMatch, CHAT_OPTIONS, CHAT_MENU, CHAT_STOP, CHAT_WIDTH, CHAT_WIDTH_IDS, DETAIL_LEVEL, DETAIL_LEVEL_IDS, NEEDS_YOU, OPEN_LINKS, SIDEBAR_NAV, SUBAGENT_BOARD, WORDS } from '#config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { useSubagentBoard } from '../subagents/boardStore';
import { openLastTheOtherWay } from '../links/openLink';
import { useClosingHelp } from '../chat/stopChat';
import { buildChatActions, chatFacts } from '../chat/chatActions';
import { copyText } from '../lib/clipboard';
import { useChatPalette } from '../chat/paletteChat';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { cycleChatWidth, setChatWidth, currentChatWidth } from '../lib/readingWidth';
import { cycleChatDetailLevel, setAllFolds, setChatDetailLevel } from '../chat/detailLevel';
import { buildTimeline } from '../chat/timeline';
import { openYantraPicker, useYantraFound } from '../yantra-import/YantraPicker';
import { APP_MEMORY, keysFor, PROJECT_CLOSE, LAYOUT, LIST_CAPS, RENDERER, SEARCH, type ShortcutId, shortcutInfo, TERMINAL, TERMINAL_CHATS, TERMINAL_COPY, YANTRA_IMPORT, TIME_LEDGER, SIMPLER, USAGE_PAGE, LESSONS } from '#config';
import { labs, setLab, useLab } from '../store/labs';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import { openCompare } from '../compare/CompareDialog';
import { openLessons } from '../lessons/lessonsUi';
import { usePrefs, tuned } from '../theme/prefs';

import type { RecallHit, SessionSearchHit, TerminalChat } from '../host/rpc';
import { PALETTE_VIEW, type PaletteKind, RECALL, RECALL_CLI_NAMES, SETTINGS_SEARCH } from '#config';
import { folderName, openPastChat, shortDate } from '../recall/pastChat';
import { formatAge, uiPlatform } from '../lib/format';
import { Age, RowMark, rowMarkKind } from '../sidebar/marks';
import { iconNameOf } from '../settings/settingsIndex';
import { navIcon } from '../settings/navIcons';
import { useOpenSetting, useSettingSearch } from '../settings/useSettingSearch';
import { StatusGlyph } from '../ui';
import { chatAttention, useNeedsYouList } from '../store/attention';
import { rowDot } from '../sidebar/rowDot';
import { useFailedStarts } from '../startfailure/failedStarts';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { preload } from '../host/preload';
import { hitShortcut, runShortcut } from '../keys/shortcuts';
import { openShortcutsGuide } from '../keys/guideStore';
import { hintShortcut } from '../keys/hints';
import { focusGroupNow } from '../app/useGlobalShortcuts';
import { useAskStop } from '../composer/useRequestStop';
import { Search, SearchX } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { copyTerminalOutput, saveTerminalOutput, useOptionalTerminalRegistry } from '../terminal';
import { useTryHideRev } from '../compare/tryHide';
import { activityAt, focusedProjectId, isListedSession, isProjectBusy, isQuickChat, isRunning, isSandbox, isUnread, poppedSession, popOutSpecOf, projectLabel, projectOfChatInFront, SANDBOX_LABEL, SANDBOX_PLACE, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { placeNoun, placeTargets, projectPaletteRows } from '../shell/placeMenu';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useTheme } from '../theme/theme';
import { REVIEW } from '@idx/protocol/config-review';
import { openSheet as openShipSheet } from '../ship/shipStore';
import { Dialog, EmptyState, Kbd, Listbox, moveActive, optionDomId, toast } from '../ui';
import { Segmented } from '../ui/Segmented';
import { Tooltip } from '../ui/Tooltip';
import { refreshFrecency, useFrecencyScores } from '../store/frecency';
import { byWhereMatched, capWithMore, newestSaidFirst, foldHitsIntoChats, fullTitle, headingOf, inDrawnOrder, kindOf, oncePerChat, type PaletteItem, paletteCounts, rankPalette } from './palette';
import { shortPath } from '../browse/Browser';
import { hitLine, isSummaryHit, titleHas } from '../browse/allChats';
import { type ArchiveEntry, matchesArchive, reasonText } from '../archive/entries';
import { type ArchiveData, loadArchive, useArchiveOps } from '../archive/useArchive';
import { useIndexNote } from '../browse/indexNote';
import { CliMark } from '../ui/CliMark';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { TILES } from '@idx/protocol/config-tiles';
import { sidebarWidthFor } from '../shell/layout';
import { useWindowSize } from '../lib/useWindowSize';
import { useHostUi } from '../host/hostSession';
import { runTileCommand } from '../store/tiles';

const LIST_ID = 'palette-list';
/** A key in the box and in the footer: outlined, quiet. */
const FOOT_KEY = 'border border-border bg-transparent text-caption text-subtle-foreground';
/** A closed palette builds no rows. */
const NO_ITEMS: PaletteItem[] = [];
const ALL_RESULTS = 'all-results';
const MORE_ROWS = 'more:rows';
/** The `chats.go` command row. */
const ALL_CHATS_ROW = 'cmd:chats.go';
const LIST_MAX = `min(${LAYOUT.paletteListVh}vh, ${LAYOUT.paletteListMaxRem}rem)`;
/** ticket 1941: a row All chats lists too. Memory notes, files and terminal-only rows are not listed there. */
const inAllChats = (r: PaletteItem): boolean => !r.more && (
  r.group === 'Chats' || r.group === 'Past chats' || (r.group === 'Messages' && /^(outside|past-line):/.test(r.id)));
/** ticket 1327: a row's tag, with the count when it stands for several hits in one chat ("Archived · 3 matches"); one hit shows as its line. */
const hitTag = (r: PaletteItem): string => [r.tag, r.repeats && r.repeats > 1 ? SEARCH.copy.sameLine(r.repeats) : ''].filter(Boolean).join(' · ');
/** Words that find the Inbox command beside its own name. */
const INBOX_ALIASES = `inbox ${NEEDS_YOU.label}`;
/** D1: how ⌘K labels a quick chat (it has no strip tab). */
export const SANDBOX_CHAT_HINT = SANDBOX_PLACE;
/** ticket 108: a sandbox project's hint (its folder path is the app's, so it says what it is instead). */
export const SANDBOX_PROJECT_HINT = SANDBOX_LABEL;

/** A chat row's project column: the project's name, or "No project". */
const chatProject = (p: Parameters<typeof projectLabel>[0] | undefined): string => (!p || isQuickChat(p) ? GLOSSARY.noProject : projectLabel(p));

export function CommandPalette() {
  const yantra = useYantraFound(); // ticket 114 (temporary)
  const open = useIdx((s) => s.paletteOpen);
  const scope = useIdx((s) => s.paletteScope);
  const recentOnly = scope === 'recent' || scope === 'switch' || scope === 'projects';
  // ticket 1600: "All actions..." of a chat menu: only that chat's actions, every one listed, no other group.
  const chatScope = scope === 'chat';
  const chatRows = useChatPalette((s) => s.rows);
  const openByWindow = useIdx((s) => s.openByWindow);
  const myWindow = useIdx((s) => s.windowId);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const needsYou = useNeedsYouList();
  const store = useIdxStore();

  const actions = useActions();
  const askStop = useAskStop();
  const handoff = useOpenInTerminalConfirm();
  const makeChatOps = useChatActionOps(handoff);
  const closingHelp = useClosingHelp();
  const terminalRegistry = useOptionalTerminalRegistry();
  const setTheme = useTheme((t) => t.setPreference);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // ticket 174: archived items are hidden everywhere else; ⌘K finds them (tagged Archived). ticket 1946: Enter reads an archived chat (it stays archived) and restores an archived project.
  const client0 = useClient();
  const archiveOps = useArchiveOps();
  const [archive, setArchive] = useState<ArchiveData | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    loadArchive(client0).then((d) => { if (live) setArchive(d); }, () => { if (live) setArchive(null); });
    return () => { live = false; };
  }, [client0, open]);
  const archiveCount = archive?.entries.length ?? 0;

  // ticket 539: Labs ▸ Frecency. Null while Off: the rows carry no score and rank exactly as before.
  const hideRev = useTryHideRev();
  const fre = useFrecencyScores();
  useEffect(() => { if (open) void refreshFrecency(); }, [open]);
  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return NO_ITEMS;
    const st = store.getState();
    // D1: quick chats have no strip tab; ⌘K labels them "Quick chat" and opening one selects its newest session.
    // ticket 58: a quick chat named after its only session (the usual case) shows once, as that session, not also as a
    // "project" with the same name right above it.
    const listed = Object.values(sessions).filter((x) => isListedSession(x, projects, st.pendingArchive));
    const perProject = new Map<string, typeof listed>();
    for (const x of listed) perProject.set(x.projectId, [...(perProject.get(x.projectId) ?? []), x]);
    const chatWithSession = new Set([...perProject].filter(([pid, xs]) => isQuickChat(projects[pid]) && xs.length === 1 && xs[0]!.title === projects[pid]!.name).map(([pid]) => pid));
    // ticket 113: every place opens and opens in a new window the same way (its own project window).
    const shownProjects = Object.values(projects).filter((p) => !p.archived && !chatWithSession.has(p.id));
    // ticket 631: a folder path only tells apart projects that share a name, in the Projects page's short form; a query still matches the full path.
    const nameCount = new Map<string, number>();
    for (const p of shownProjects) nameCount.set(projectLabel(p), (nameCount.get(projectLabel(p)) ?? 0) + 1);
    // an empty ⌘K lists the projects open as tabs (in any window) first.
    const openIds = new Set([...Object.values(openByWindow).flat(), ...(st.windowProjectIds ?? [])]);
    const projectItems = shownProjects.map((p): PaletteItem => ({
      id: `project:${p.id}`, group: 'Projects', label: projectLabel(p),
      // What tells a project apart (Sandbox, or the short path of a shared name) sits in the column where a chat names its project.
      project: isQuickChat(p) ? SANDBOX_CHAT_HINT : isSandbox(p) ? SANDBOX_PROJECT_HINT : (nameCount.get(projectLabel(p)) ?? 0) > 1 ? shortPath(p.path) : '',
      match: p.path, ...(!recentOnly && openIds.has(p.id) ? { openTab: true } : {}), recency: p.lastOpenedAt, ...(fre ? { frecency: fre.project[p.id] ?? 0 } : {}),
      running: ['needs_you', 'working'].includes(isProjectBusy(st, p.id) ?? ''),
      run: () => void actions.openChat(p.id),
      runNewWindow: () => void actions.openProjectWindow(p.id),
      runBringHere: () => void actions.bringProjectHere(p.id),
    }));
    // Same rule as Home: sessions of archived projects are not offered (opening one would un-archive it).
    // one Chats group; every row reads state · title · project · agent · age in fixed columns. The opening message is not drawn
    // beside the title (it only repeated it); it stays searchable as hidden text.
    const now = Date.now();
    const sessionItems = listed.map((x): PaletteItem => ({
      id: `session:${x.id}`, group: 'Chats', label: fullTitle(sessionLabel(x), x.preview), recency: activityAt(x), sessionId: x.id, ...(fre ? { frecency: fre.chat[x.id] ?? 0 } : {}),
      project: chatProject(projects[x.projectId]), ...(x.preview ? { said: x.preview } : {}),
      match: [x.kind, x.model ?? '', x.preview ?? '', x.smart?.summary, ...(x.smart?.tags ?? [])].filter(Boolean).join(' '),
      meta: <Age at={activityAt(x)} now={now} />,
      running: isRunning(st, x) || x.status === 'needs_you',
      run: () => {
        // ticket 7: a chat popped out into its own window is focused there, never reopened here.
        const popped = poppedSession(store.getState(), x.projectId, x.id);
        if (popped) { void preload().views.focus(popped.id); return; }
        // ticket 76: the one open rule (focus the window that has it, else here / a new window).
        void actions.openChat(x.projectId, x.id);
      },
      runNewWindow: () => void actions.popOut(popOutSpecOf(x)),
      runBringHere: () => void actions.openChat(x.projectId, x.id, 'bringHere'),
      ...(x.projectId === st.activeProjectId && st.columnFit >= 2 ? { runInColumn: () => actions.openInColumn(x.id) } : {}),
    }));
    const cmd = (id: string, label: string, run: () => void, keys?: string): PaletteItem =>
      ({ id: `cmd:${id}`, group: 'Commands', label, recency: 0, running: false, run, ...(keys ? { keys } : {}) });
    /** A command that is also a shortcut: its key hint comes from the shared table (config.ts). */
    const sc = (id: ShortcutId, label: string, run: () => void): PaletteItem => cmd(id, label, run, shortcutInfo(id).keys[0]);
    const active = st.activeProjectId ? projects[st.activeProjectId] : undefined;
    const activeSession = selectActiveSessionId(st);
    const sessionPopped = st.activeProjectId ? poppedSession(st, st.activeProjectId, activeSession) !== null : false;
    const turnRunning = activeSession ? sessions[activeSession]?.status === 'working' : false;
    const noun = active ? placeNoun(active) : 'project';
    // ticket 529: the chat in front, from the one chat-actions builder.
    const frontChat = activeSession;
    const chatFactsNow = frontChat ? chatFacts(st, frontChat, { inFront: true, resume: null }) : null;
    const chatItems: PaletteItem[] = chatFactsNow && frontChat ? buildChatActions('palette', chatFactsNow, makeChatOps(frontChat, {
      rename: () => { runShortcut('session.rename'); },
      copyAnswer: () => { runShortcut('answer.copy'); }, copyTranscript: () => { runShortcut('session.copyTranscript'); }, copyMarkdown: () => { runShortcut('session.copyMarkdown'); },
      copyId: () => { const s = st.sessions[frontChat]; const ref = s ? chatReferenceText(s.title, s.id) : null; if (ref) void copyText(ref, CHAT_LINK.copy.copiedWhat); },
    // ticket 632 (menus audit): like the chat menus, only what can work now is listed.
    })).filter((a) => !a.disabled).flatMap((a): PaletteItem[] => ([{ id: `cmd:chat.${a.id}`, group: 'Commands' as const, label: a.label, recency: 0, running: false, run: a.run,
      ...(a.keys ? { keys: a.keys } : {}), ...(a.description ? { hint: a.description } : {}), ...(a.disabled ? { disabled: true } : {}) }])) : [];
    const commands = [
      // ticket 2003: the same New chat as the sidebar button, and the key that does it from where you are.
      cmd('chat.new', 'New chat', () => void actions.newChatHere(), shortcutInfo(projectOfChatInFront(st) ? 'session.new' : 'chat.new').keys[0]),
      // Home is where a window lands. An empty box lists no waiting chats, so this is its door to them ("needs you" finds it too).
      { ...sc('inbox.go', shortcutInfo('inbox.go').label, () => actions.openHome()), match: INBOX_ALIASES },
      // ticket 1166: ship from the chat in front. Both only open the sheet (the Changes view's ship bar, or under the latest card); nothing is committed or sent from here.
      ...(frontChat ? [
        cmd('ship.commit', REVIEW.copy.card.commit, () => { openShipSheet(frontChat, 'commit'); actions.openPanel('diff'); }),
        cmd('ship.pr', REVIEW.copy.card.openPullRequest, () => { openShipSheet(frontChat, 'ship'); actions.openPanel('diff'); }),
      ] : []),
      sc('projects.go', 'Projects', () => actions.openProjects()),
      // ticket 99: only with a project in front (on the New chat page it would have nothing to add a chat to).
      ...(active ? [cmd('session.new', SIDEBAR_NAV.copy.newChatIn(noun), () => void actions.newSession())] : []),
      sc('sandbox.new', ACTION_COPY.newSandbox, () => void actions.newSandbox()),
      // ticket 275: Antigravity (Google) opens in a terminal you type into; the app automates nothing.
      cmd('antigravity.new', 'New Antigravity chat', () => void actions.newAntigravityChat()),
      ...(active ? [sc('claude.terminal', 'New chat in terminal', () => void actions.newTerminalChat())] : []),
      sc('window.new', 'New window', () => void preload().newWindow()),
      cmd('project.openRecent', PROJECT_CLOSE.copy.openProject, () => actions.setPaletteOpen(true, 'projects')),
      sc('project.open', `${ACTION_COPY.addFolderAsProject}\u2026`, () => void actions.addFolder()),
      sc('attention.next', NEEDS_YOU.jumpToNext, () => actions.jumpToNextAttention()),
      sc('attention.prev', shortcutInfo('attention.prev').label, () => actions.jumpToPrevAttention()),
      sc('review.next', shortcutInfo('review.next').label, () => actions.reviewNext()),
      sc('sidebar.toggle', 'Toggle sidebar', () => actions.toggleSidebar()),
      sc('panel.toggle', 'Toggle right panel', () => actions.togglePanel()),
      sc('panel.maximize', shortcutInfo('panel.maximize').label, () => actions.toggleMaximizePanel()),
      ...(active ? [sc('drawer.toggle', 'Toggle terminal drawer', () => actions.toggleDrawer())] : []),
      sc('composer.focus', 'Focus the message box', () => actions.focusComposer()),
      sc('composer.sendAndNew', shortcutInfo('composer.sendAndNew').label, () => { runShortcut('composer.sendAndNew'); }),
      // Effort is a command, not a chip. Each level sets the next reply.
      cmd('composer.effort.default', `Effort: ${CHAT_OPTIONS.effortDefault}`, () => void actions.setChatOptions({ effort: null })),
      ...CHAT_OPTIONS.effortLevels.map((l) => cmd(`composer.effort.${l.id}`, `Effort: ${l.label}`, () => void actions.setChatOptions({ effort: l.id }))),
      // The CLI is fixed once a chat has started. Before the first send, each account is a row.
      ...(!activeSession ? st.profiles.map((p) => cmd(`composer.cli.${p.id}`, `agent: ${p.label}`, () => actions.setDraftProfile(p.id))) : []),
      sc('composer.pasteScreenshot', 'Attach latest screenshot', () => { runShortcut('composer.pasteScreenshot'); }),
      sc('close.focused', 'Close the chat, panel or tab in focus', () => void actions.closeFocused('main')),
      ...(turnRunning ? [sc('turn.stop', 'Stop the running reply', () => { if (activeSession) askStop(activeSession); })] : []),
      ...(active ? [cmd('reveal-project', revealInFolderLabel(uiPlatform()).replace(/^(Reveal|Show) /, `$1 this ${noun} `), () => void preload().revealInFinder(active.path))] : []),
      // ticket 639: the project in front, the rows of its one menu (placeMenu): open in a new window, pin, terminal, move to a project,
      // import, archived chats, close, archive or discard. Same words and keys as the menu; settings stay in the menu.
      ...(active ? projectPaletteRows(active, actions, placeTargets(st, active.id)).map((e) => cmd(`project.${e.id}`, e.label, e.onSelect, e.keys)) : []),
      // ticket 597: Try it N ways (Labs switch, ships Off): only with a project in front and the switch allowing it for that project.
      ...(active && labs.allows(TRY_N_WAYS.labId, { projectId: active.id }) ? [cmd('try-n-ways', TRY_N_WAYS.copy.action, () => openCompare(active.id))] : []),
      // ticket 76: every project, searchable and sortable (also from the sidebar, Home and a project window's switcher).
      cmd('show-archived', archiveCount > 0 ? GLOSSARY.archiveCount(archiveCount) : GLOSSARY.archive, () => actions.openArchive()),
      // ticket 114 (temporary): only when Yantra data is on this Mac.
      ...(yantra ? [cmd('yantra-pick', YANTRA_IMPORT.copy.command, openYantraPicker)] : []),
      sc('chats.go', ALL_CHATS.copy.title, () => actions.openAllChats()),
      cmd('outputs', OUTPUTS.copy.command, () => actions.openOutputs(null)), // ticket 1933: every project; a project's own menu opens just its files
      cmd('all-quick-chats', 'All chats with no project…', () => actions.openBrowser({ kind: 'chats', projectId: null })),
      ...(active ? [cmd('all-chats', `All chats in ${projectLabel(active)}…`, () => actions.openBrowser({ kind: 'chats', projectId: active.id }))] : []),
      // ticket 294: the link last opened, the other way (built-in browser <-> your browser).
      cmd('open-link-other', OPEN_LINKS.copy.paletteOther, () => { if (!openLastTheOtherWay()) toast({ title: OPEN_LINKS.copy.paletteNone }); }),
      sc('panel.files', shortcutInfo('panel.files').label, () => actions.openPanel('files', 'files')),
      sc('panel.browser', shortcutInfo('panel.browser').label, () => actions.openPanel('browser')),
      sc('panel.diff', shortcutInfo('panel.diff').label, () => actions.openPanel('diff')),
      sc('panel.details', shortcutInfo('panel.details').label, () => actions.openPanel('details')),
      sc('panel.info', shortcutInfo('panel.info').label, () => actions.openPanel('info')),
      sc('panel.terminal', shortcutInfo('panel.terminal').label, () => actions.openPanel('terminal')),
      // ticket 704: the Sub-agents board in Details (a choice of the user's; nothing opens it by itself).
      cmd('subagents', SUBAGENT_BOARD.copy.command, () => { useSubagentBoard.getState().set(true); actions.openPanel('details'); }),
      cmd('terminal', 'New terminal', () => void actions.openTerminal()),
      // ticket 181: manual fallback for a terminal whose screen looks scattered (a TUI drawn for the wrong size).
      // ticket 304: copy what the terminal in front shows, as plain text (only while a terminal is on screen in this window).
      ...(terminalRegistry?.front?.() ? [
        sc('terminal.find', 'Find in the terminal', () => { runShortcut('terminal.find'); }),
        sc('terminal.fontBigger', 'Terminal text: bigger', () => { runShortcut('terminal.fontBigger'); }),
        sc('terminal.fontSmaller', 'Terminal text: smaller', () => { runShortcut('terminal.fontSmaller'); }),
        sc('terminal.clear', 'Clear terminal', () => { runShortcut('terminal.clear'); }),
        sc('terminal.copyOutput', 'Copy terminal output', () => { runShortcut('terminal.copyOutput'); }),
        cmd('terminal-copy-last', `Copy terminal output: last ${TERMINAL_COPY.paletteLastLines} lines`, () => void copyTerminalOutput(terminalRegistry, null, { kind: 'lastLines', count: TERMINAL_COPY.paletteLastLines })),
        cmd('terminal-save', 'Save terminal output as file…', () => void saveTerminalOutput(terminalRegistry, null)),
        cmd('terminal-copy-screen', 'Copy terminal output: visible screen', () => void copyTerminalOutput(terminalRegistry, null, { kind: 'screen' })),
      ] : []),
      ...(terminalRegistry ? [cmd('terminal-redraw', TERMINAL.recovery.copy.label, () => { terminalRegistry.redrawVisible(); })] : []),
      // ticket 7: pop-out / dock back, from ⌘K too.
      // ticket 529: pop out / dock back, rename, fork, pin, retry, rewind, stop, archive, show terminal and the copy actions: one builder (chat/chatActions.ts).
      ...chatItems,
      // Chats standing together: arrange them, move the one in front, fill the view with it.
      ...Object.values(arrangeRows(st, actions, frontChat)).flat().map((r) => cmd(r.id, r.palette, r.run)),
      sc('settings.open', 'Open settings', () => actions.openSettings()),
      // ticket 1165: Activity (limits, cost, scheduled work, time) and Past chats are places; "Usage", "Time ledger" and "Archive" below open them too.
      sc('activity.go', 'Usage', () => actions.openActivity()),
      cmd('memory', APP_MEMORY.copy.pageTitle, () => actions.openMemory()),
      cmd('hosts', REMOTE_HOST.copy.palette, () => useHostUi.getState().setOpen(true)),
      ...(st.windowProjectIds.length > 1 || st.view === 'tiles' ? [cmd('tiles', st.view === 'tiles' ? TILES.copy.toggleBack : TILES.copy.toggle, () => { const own = focusedProjectId(st); if (st.view === 'tiles') { if (own) void actions.openProject(own); else store.setState({ view: 'chat' }); } else store.setState({ view: 'tiles' }); })] : []),
      cmd('running-on-mac', RUN_WATCH.view.copy.command, () => actions.openRunning()),
      cmd('scheduled', SCHEDULES.copy.palette, () => actions.openScheduled()),
      { ...cmd('past-chats', RECALL.page.title, () => actions.openAllChats(null, 'outside')), hint: RECALL.page.paletteHint, match: RECALL.page.paletteMatch }, // ticket 1405
      // ticket 522: the lessons ledger (Labs ▸ Lessons), on demand only.
      ...(labs.allows(LESSONS.labId, { projectId: st.activeProjectId }) ? [{ ...cmd('lessons', LESSONS.copy.palette, openLessons), hint: LESSONS.copy.paletteHint }] : []),
      // ticket 732: the time ledger's view.
      cmd('time-ledger', TIME_LEDGER.copy.paletteCommand, () => actions.openActivity('time')),
      // ticket 1877: the one-click way back to the old screen, while it is offered.

      // ticket 1908: Quick entry, for the day its key is off or taken.
      ...(preload().quickEntry ? [cmd('quick-entry', QUICK_ENTRY.copy.command, () => void preload().quickEntry?.summon())] : []),
      // ticket 167: every key-only action has a click path: the guide, reopen-closed and find-in-transcript were menu/key only.
      sc('shortcuts.guide', 'Keyboard shortcuts', () => openShortcutsGuide(focusGroupNow(store.getState()))),
      sc('tab.reopen', 'Reopen closed tab or window', () => void actions.reopenClosed()),
      // ticket 231: the chat width, by name or one step at a time (the width button in the chat header does the same).
      sc('chat.width', CHAT_WIDTH.copy.command, () => { cycleChatWidth(st.activeProjectId); }),
      ...CHAT_WIDTH_IDS.map((id) => cmd(`chat-width-${id}`, CHAT_WIDTH.copy.commandSet(CHAT_WIDTH.labels[id]), () => {
        const { source } = currentChatWidth(st.activeProjectId);
        setChatWidth(id, source === 'window' || !st.activeProjectId ? 'window' : 'project', st.activeProjectId);
      })),
      // ticket 247: how much of Claude's work the chat shows, and every step open or closed at once.
      ...(activeSession ? [
        sc('detail.cycle', DETAIL_LEVEL.copy.command, () => { cycleChatDetailLevel(activeSession); }),
        ...DETAIL_LEVEL_IDS.map((id) => cmd(`detail-level-${id}`, DETAIL_LEVEL.copy.commandSet(DETAIL_LEVEL.labels[id]), () => setChatDetailLevel(activeSession, id))),
        sc('folds.expandAll', DETAIL_LEVEL.copy.expandAll, () => setAllFolds(activeSession, buildTimeline(st.messages[activeSession] ?? [], st.sessions[activeSession]?.status === 'working'), true)),
        sc('folds.collapseAll', DETAIL_LEVEL.copy.collapseAll, () => setAllFolds(activeSession, buildTimeline(st.messages[activeSession] ?? [], st.sessions[activeSession]?.status === 'working'), false)),
      ] : []),
      // ticket 232: frees the chat's memory and keeps it in the list (only while its program runs); a busy chat asks first.
      cmd('closing-help', CHAT_STOP.closing.palette, () => closingHelp.show()),
      // ticket 304: the session as Markdown (from the CLI's own transcript), also for a chat shown as a terminal; more choices in the chat's ⋯ menu.
      ...(activeSession ? [sc('transcript.find', 'Find in the transcript', () => { runShortcut('transcript.find'); })] : []),
      ...(st.view === 'tiles' ? (Object.keys(TILES.commands) as Array<keyof typeof TILES.commands>).map((key) => cmd(`tile-${key}`, TILES.copy[key], () => { void runTileCommand(TILES.commands[key], 'tiles'); })) : []),
      cmd('theme-dark', 'Appearance: dark', () => setTheme('dark')),
      cmd('theme-light', 'Appearance: light', () => setTheme('light')),
      cmd('theme-system', 'Appearance: match system', () => setTheme('system')),
    ];
    if (scope === 'chat') return chatRows.map((r): PaletteItem => ({ id: `cmd:chat-row.${r.id}`, group: 'Commands', label: r.label, recency: 0, running: false, run: r.run, ...(r.keys ? { keys: r.keys } : {}), ...(r.hint ? { hint: r.hint } : {}), ...(r.on ? { tag: CHAT_MENU.on } : {}) }));
    // ticket 415 Go to project…: projects only (no quick chats), most recently used first; opening one adds it as a tab and a sidebar entry.
    if (scope === 'projects') return projectItems.filter((i) => !isQuickChat(projects[i.id.slice('project:'.length)]));
    if (scope === 'switch') {
      // ticket 182: the quick switcher: pinned projects first, then recent; every open project says where it is open.
      const where = (projectId: string): string | undefined => {
        const w = Object.entries(openByWindow).find(([, ids]) => ids.includes(projectId))?.[0];
        // ticket 935: only a place elsewhere is worth a tag; "This window" on every row said nothing.
        return w === undefined || w === myWindow ? undefined : GLOSSARY.window.elsewhere;
      };
      // ticket 1183 UX-26: the project in front, and its chats, come first; after that by last use (not the other projects' chats first).
      const front = st.activeProjectId;
      return [
        ...projectItems.map((i) => { const p = projects[i.id.slice('project:'.length)]; const tag = where(p?.id ?? ''); return { ...i, ...(p?.pinned ? { pinned: true } : {}), ...(p?.id === front ? { current: true } : {}), ...(tag ? { tag } : {}) }; }),
        ...sessionItems.map((i) => { const s = sessions[i.id.slice('session:'.length)]; const tag = s ? where(s.projectId) : undefined; return { ...i, ...(s?.projectId === front ? { current: true } : {}), ...(tag ? { tag } : {}) }; }),
      ];
    }
    return recentOnly ? [...projectItems, ...sessionItems] : [...projectItems, ...sessionItems, ...commands];
    // `open`: the active project/session are read from the store each time the palette opens.
  }, [open, recentOnly, scope, chatRows, openByWindow, myWindow, projects, sessions, store, actions, setTheme, yantra, archiveCount, handoff.confirm, makeChatOps, closingHelp, askStop, fre, hideRev]);
  const prompt = scope === 'chat' ? CHAT_MENU.paletteChat : scope === 'projects' ? 'Go to a project (recent first)' : scope === 'switch' ? 'Switch to a project or chat' : recentOnly ? 'Open a recent project or chat' : 'Search projects, chats and commands';

  // Full-text search over message text (audit Later): asked of the host after a pause, listed under the ranked items.
  const client = useClient();
  const [hits, setHits] = useState<SessionSearchHit[]>([]);
  // The word "searching" stays hidden unless the host is slow, so a fast index never flickers the footer.
  const [searching, setSearching] = useState(false);
  // ticket 700: `in:project` / `cli:grok` narrow the message search; the other groups rank on the words alone.
  // ticket 702: `label:` / `ticket:` narrow the Chats to those whose rule-read labels match (ticket, branch, area, CLI, PR); they replace the message search.
  const lf = useMemo(() => splitLabelFilters(query), [query]);
  const labelFiltering = lf.labels.length + lf.tickets.length > 0;
  const parsed = useMemo(() => parseSearchQuery(lf.text), [lf.text]);
  const rankQuery = parsed.text || (labelFiltering ? '' : query);
  useEffect(() => {
    const q = query.trim();
    if (!open || chatScope || labelFiltering || q.length < SEARCH.minQueryChars) { setHits([]); return; }
    let live = true;
    let slow: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      slow = setTimeout(() => { if (live) setSearching(true); }, SEARCH.searchingAfterMs);
      client.call('session.search', { query: q }).then(
        (h) => { if (live) { clearTimeout(slow); setSearching(false); setHits(h ?? []); } },
        () => { if (live) { clearTimeout(slow); setSearching(false); setHits([]); } },
      );
    }, SEARCH.debounceMs);
    return () => { live = false; clearTimeout(timer); clearTimeout(slow); setSearching(false); };
  }, [client, open, query, labelFiltering, chatScope]);
  // ticket 920: Past chats: every CLI's saved chats on this Mac (one row per chat, repeats folded), from the host's own read-only index.
  const [past, setPast] = useState<RecallHit[]>([]);
  useEffect(() => {
    const q = parsed.text.trim();
    if (!open || chatScope || labelFiltering || q.length < SEARCH.minQueryChars) { setPast([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      client.call('recall.search', { query: q, limit: LIST_CAPS.palette['Past chats'], ...(parsed.clis[0] && parsed.clis[0] in RECALL_CLI_NAMES ? { cli: parsed.clis[0] as RecallHit['cli'] } : {}), ...(parsed.projects[0] ? { folder: parsed.projects[0] } : {}) })
        .then((h) => { if (live) setPast(Array.isArray(h) ? h : []); }, () => { if (live) setPast([]); });
    }, SEARCH.debounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [client, open, parsed, labelFiltering, chatScope]);
  // ticket 700: while the index is first being built, say so (older chats may be missing from the results).
  const indexNote = useIndexNote(open && !chatScope && query.trim().length >= SEARCH.minQueryChars, query);
  // a hit is drawn as the row of what it is in (a chat's title, project, agent, age), with the matching text on a second, quieter line.
  // A chat's summary row is left out where a line that was said matched too: that line is the one a jump can reach.
  const saidIn = useMemo(() => new Set(hits.filter((h) => !isSummaryHit(h)).map((h) => h.sessionId)), [hits]);
  const messageItems = useMemo(() => hits.filter((h) => !isSummaryHit(h) || !saidIn.has(h.sessionId)).flatMap((h): PaletteItem[] => {
    const snippet = hitLine(h);
    // ticket 716: a hit in a chat started elsewhere (not a chat of this app yet): Enter opens Started elsewhere with that chat's preview.
    if (h.outside) {
      const o = h.outside;
      return [{
        id: `outside:${h.messageId}`, group: 'Messages', label: o.title || OUTSIDE_CHATS.copy.untitled, snippet, chatKey: `outside:${o.cli}:${o.nativeId}`,
        tag: OUTSIDE_CHATS.copy.paletteHit(CLI_MARK.names[o.cli]),
        project: chatProject(projects[h.projectId]), meta: formatAge(Date.now() - h.ts),
        recency: h.ts, running: false, run: () => actions.openImport(h.projectId, { cli: o.cli, nativeId: o.nativeId }),
      }];
    }
    if (h.source === 'memory' || h.memoryId) {
      return [{
        id: `memory:${h.memoryId ?? h.messageId}`, group: 'Messages', label: h.title || LIBRARY.copy.memoryTag, snippet, tag: LIBRARY.copy.memoryTag,
        meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => {
          if (projects[h.projectId]) void actions.openProject(h.projectId);
          else { toast({ title: LIBRARY.copy.memoryMissing }); actions.openSettings('connections'); }
        },
      }];
    }
    if (h.source === 'output' || h.outputId) {
      return [{
        id: `output:${h.outputId ?? h.messageId}`, group: 'Messages', label: h.title || LIBRARY.copy.outputTag, snippet, tag: LIBRARY.copy.outputTag,
        meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => actions.openOutputs(h.projectId === LIBRARY.noProject ? null : h.projectId, h.outputId ?? null),
      }];
    }
    if (h.past) {
      const pastHit = h.past;
      return [{
        id: `past-line:${pastHit.id}:${pastHit.seq}`, group: 'Messages', label: h.title || OUTSIDE_CHATS.copy.untitled, snippet, chatKey: `past:${pastHit.id}`,
        meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => openPastChat(pastHit.id, pastHit.seq, parsed.text),
      }];
    }
    const session = sessions[h.sessionId];
    const archivedEntry = session ? undefined : [...(archive?.entries ?? []), ...(archive?.inArchivedProjects ?? [])].find((e) => e.key === `session:${h.sessionId}`);
    const chat = session ?? archivedEntry?.session;
    if (!chat && !archivedEntry) return [];
    const chatName = chat ? fullTitle(sessionLabel(chat), chat.preview) : archivedEntry!.title;
    const projectName = projects[h.projectId] ? chatProject(projects[h.projectId]) : archivedEntry?.where ?? chatProject(undefined);
    // Words in the chat's name open the chat where it was left; other words jump to the line that has them.
    const reveal = () => (titleHas(parsed.text, chatName) ? actions.openChat(h.projectId, h.sessionId) : actions.revealMessage({ projectId: h.projectId, sessionId: h.sessionId, messageId: h.messageId, ts: h.ts, term: parsed.text }));
    return [{
      // A hit in a chat of this app is a row of the one Chats group: the chat, then the matching text.
      id: `message:${h.messageId}`, group: 'Chats', label: chatName, snippet, chatKey: `session:${h.sessionId}`, ...(archivedEntry ? { tag: GLOSSARY.archive } : {}),
      project: projectName, meta: <Age at={h.ts} now={Date.now()} />,
      ...(session ? { sessionId: session.id } : {}),
      recency: h.ts, running: false,
      run: () => void reveal(),
    }];
  }), [hits, saidIn, sessions, projects, actions, archive, parsed.text]);
  const pastItems = useMemo(() => {
    const now = Date.now();
    // A line already shown under Messages covers that chat, so the folded row is left out.
    const shown = new Set<string>();
    for (const h of hits) {
      shown.add(h.sessionId);
      if (h.past) shown.add(h.past.id);
    }
    return past.filter((p) => !(shown.has(p.id) || (p.held && shown.has(p.held.sessionId)))).map((p): PaletteItem => ({
      id: `past:${p.id}`, group: 'Past chats', label: p.title || OUTSIDE_CHATS.copy.untitled, chatKey: `past:${p.id}`, snippet: { text: p.snippet, ...(p.matches.length > 0 ? { marks: p.matches } : {}) },
      tag: [RECALL_CLI_NAMES[p.cli], p.agent ? RECALL.copy.agentTag : '', p.repeats.length ? RECALL.copy.repeats(p.repeats.length) : ''].filter(Boolean).join(' · '),
      // Its folder in the project column, its date in the age column.
      project: p.folder ? folderName(p.folder) : '', meta: shortDate(p.updatedAt, now),
      recency: p.updatedAt, running: false,
      // Held by a chat here: open that chat at the message; otherwise the read-only reader, at the message.
      run: p.held
        ? () => { const h = p.held!; if (h.messageId && !titleHas(parsed.text, p.title)) void actions.revealMessage({ projectId: h.projectId, sessionId: h.sessionId, messageId: h.messageId, ts: p.ts, term: parsed.text }); else void actions.openChat(h.projectId, h.sessionId); }
        : () => openPastChat(p.id, p.seq, parsed.text),
    }));
  }, [past, hits, actions, parsed.text]);
  // ticket 63: recent Claude Code chats started in a terminal (in known projects), offered to open here.
  const [terminalChats, setTerminalChats] = useState<TerminalChat[]>([]);
  useEffect(() => {
    if (!open || chatScope) return;
    let live = true;
    client.call('session.terminalChats', { recentOnly: true, limit: TERMINAL_CHATS.paletteLimit })
      .then((list) => { if (live) setTerminalChats(Array.isArray(list) ? list : []); }, () => { if (live) setTerminalChats([]); });
    return () => { live = false; };
  }, [client, open, chatScope]);
  const terminalItems = useMemo(() => {
    const now = Date.now();
    return terminalChats.map((t): PaletteItem => ({
      id: `terminal:${t.providerSessionId}`, group: 'From terminal', label: t.title || 'Untitled chat',
      project: chatProject(projects[t.projectId]), meta: formatAge(now - t.lastModified), recency: t.lastModified, running: false,
      run: () => void actions.openTerminalChat(t),
    }));
  }, [terminalChats, projects, actions]);
  const archivedItems = useMemo(() => (query.trim() && !chatScope ? [...(archive?.entries ?? []), ...(archive?.inArchivedProjects ?? [])].filter((e) => matchesArchive(e, query)).map((e: ArchiveEntry): PaletteItem => ({
    id: `archived:${e.key}`, group: 'Archive', label: e.title, tag: GLOSSARY.archive,
    project: e.where, hint: `${reasonText(e, archive?.idleDays)} · ${e.group === 'Chats' ? 'Enter reads it' : 'Enter restores'}`, recency: e.archivedAt ?? e.lastAt, running: false,
    run: () => void (e.group === 'Chats' ? actions.openChat(e.projectId, e.session?.id) : archiveOps.restore([e], { open: true })),
  })) : []), [archive, query, actions, archiveOps, chatScope]);
  // ticket 935: Settings pages and single settings, by name or a plainer word ("zoom", "theme"), with the value each has now.
  const settingHits = useSettingSearch(rankQuery, SETTINGS_SEARCH.paletteLimit, open && !recentOnly && !chatScope && !labelFiltering);
  const openSetting = useOpenSetting();
  const settingItems = useMemo(() => settingHits.map((r): PaletteItem => ({
    id: `setting:${r.entry.id}`, group: 'Settings', label: r.entry.title, ...(r.where ? { hint: r.where } : {}), score: r.score, settingIcon: navIcon(iconNameOf(r.entry)),
    // The value is set apart from the trail, so "Appearance  Auto" never reads as one phrase.
    ...(r.value ? { meta: <span data-setting-value className="text-muted-foreground">{r.value}</span> } : {}),
    recency: 0, running: false, run: () => openSetting(r.entry),
  })), [settingHits, openSetting]);
  const ranked = useMemo(() => (chatScope ? items : labelFiltering
    ? items.filter((i) => i.group === 'Chats' && labelsMatch(sessions[i.id.slice('session:'.length)]?.labels, lf))
    : [...items, ...settingItems, ...terminalItems, ...archivedItems]), [items, settingItems, terminalItems, archivedItems, labelFiltering, lf, sessions, chatScope]);
  // the kind filters under the box (All, Chats, Projects, Commands; Started elsewhere only while its Labs switch is on).
  const elsewhereOn = useLab(OUTSIDE_CHATS.labId).state !== 'off';
  const kinds = useMemo(() => PALETTE_VIEW.kinds.filter((k) => k !== 'elsewhere' || elsewhereOn), [elsewhereOn]);
  const [kindPicked, setKind] = useState<PaletteKind>('all');
  // A palette closed any way (Esc, ⌘K again, a click outside) opens next time on All.
  useEffect(() => { if (!open) { setKind('all'); setQuery(''); } }, [open]);
  const kind: PaletteKind = recentOnly || !kinds.includes(kindPicked) ? 'all' : kindPicked;
  const typed = query.trim() !== '';
  // At rest the dialog is the box and the list: the kind filters and the in: / cli: hint come with the first letter (or with Tab).
  const filtersShown = !recentOnly && !chatScope && (query !== '' || kind !== 'all');
  // ticket 935: in the order drawn (each heading once), so the arrow keys walk the list top to bottom.
  // While the palette closes, the rows it showed stay as they were; nothing is ranked again until it opens.
  const lastResults = useRef<PaletteItem[]>(NO_ITEMS);
  // ticket 2043: everything a typed search matched, before the filter and the caps: the number on each filter counts it.
  const matched = useMemo(() => {
    if (!open || !typed || chatScope) return NO_ITEMS;
    const top = rankPalette(ranked, rankQuery, Date.now(), Number.POSITIVE_INFINITY);
    const folded = foldHitsIntoChats(top, messageItems);
    return [...folded.top, ...folded.hits.slice(0, LIST_CAPS.palette.Messages), ...oncePerChat(pastItems).slice(0, LIST_CAPS.palette['Past chats'])];
  }, [open, typed, chatScope, ranked, rankQuery, messageItems, pastItems]);
  // A filter draws one page of its rows at a time; its last row brings the next, so the filter's number is always reachable.
  const pageKey = `${kind}\n${query}`;
  const [paged, setPaged] = useState({ key: '', pages: 1 });
  const pages = paged.key === pageKey ? paged.pages : 1;
  const inFilter = useMemo(() => (typed && kind !== 'all' ? byWhereMatched(matched.filter((r) => kindOf(r, elsewhereOn) === kind), rankQuery) : NO_ITEMS), [typed, kind, matched, elsewhereOn, rankQuery]);
  // ticket 2048: a short window (or large text) gives the empty box fewer chats and projects until commands are in view (the layout effect below measures it).
  const { width: windowW, height: windowH } = useWindowSize();
  const fitKey = `${windowW}x${windowH}`;
  const [fit, setFit] = useState({ key: '', step: 0 });
  const fitStep = fit.key === fitKey ? fit.step : 0;
  const results = useMemo(() => {
    if (!open) return lastResults.current;
    const limit = tuned('paletteResults');
    const inKind = (r: PaletteItem) => kind === 'all' || kindOf(r, elsewhereOn) === kind;
    if (chatScope) return inDrawnOrder(rankPalette(ranked, rankQuery, Date.now(), Number.POSITIVE_INFINITY));
    // The quick switcher and Go to project keep their own short lists (a few of each group).
    if (recentOnly && !typed) return inDrawnOrder(rankPalette(ranked, '', Date.now(), limit, LIST_CAPS.palette));
    if (!typed) {
      // an empty box is a short start, not every row: recent chats, projects (open ones first), then the top commands.
      const all = rankPalette(ranked.filter(inKind), '', Date.now(), Number.POSITIVE_INFINITY);
      if (kind !== 'all') return inDrawnOrder(all).slice(0, limit);
      const pick = (g: PaletteItem['group']) => all.filter((r) => r.group === g);
      const recent = pick('Chats').map((r) => ({ ...r, heading: PALETTE_VIEW.copy.recentChats }));
      const capped = capWithMore([...recent, ...pick('Projects'), ...pick('Commands').filter((r) => r.id !== ALL_CHATS_ROW)], PALETTE_VIEW.emptyCaps[fitStep]!, elsewhereOn);
      // ticket 2005, 2048: the recent chats end in ONE line, the door to every chat (archived ones too); the Chats filter is a Tab away.
      const door = all.find((r) => r.id === ALL_CHATS_ROW);
      const start = door ? capped.filter((r) => r.more !== 'chats') : capped;
      if (door && recent.length > 0) start.splice(start.findLastIndex((r) => r.group === 'Chats') + 1, 0, { ...door, group: 'Chats', heading: PALETTE_VIEW.copy.recentChats });
      return start;
    }
    // ticket 1327: a chat is one row, with its first matching line and the count of the rest (`matched`, the same rows the filters count).
    if (kind === 'all') return byWhereMatched(capWithMore(newestSaidFirst(inDrawnOrder(matched), rankQuery), PALETTE_VIEW.typedCaps, elsewhereOn), rankQuery);
    const shown = inFilter.slice(0, limit * pages);
    const last = shown[shown.length - 1];
    const left = inFilter.length - shown.length;
    return last && left > 0 ? [...shown, { id: MORE_ROWS, group: last.group, heading: headingOf(last), label: PALETTE_VIEW.copy.more(left), more: kind, recency: 0, running: false, run: () => {} }] : shown;
  }, [open, ranked, rankQuery, matched, inFilter, pages, kind, elsewhereOn, recentOnly, typed, chatScope, fitStep]);
  if (open) lastResults.current = results;
  const counts = useMemo(() => paletteCounts(results, elsewhereOn), [results, elsewhereOn]);
  // ticket 2043: a typed search draws only the filters that have something behind them (and the one in use), each with its number.
  const perKind = useMemo(() => {
    const n: Partial<Record<PaletteKind, number>> = { all: matched.length };
    for (const r of matched) { const k = kindOf(r, elsewhereOn); n[k] = (n[k] ?? 0) + 1; }
    return n;
  }, [matched, elsewhereOn]);
  const drawnKinds = useMemo(() => (typed ? kinds.filter((k) => k === 'all' || k === kind || (perKind[k] ?? 0) > 0) : kinds), [typed, kinds, kind, perKind]);
  // ticket 1941: a typed search that lists chats ends with the same words in All chats.
  const rows = useMemo(() => {
    const words = query.trim();
    if (words.length < SEARCH.minQueryChars || recentOnly || chatScope || labelFiltering || (kind !== 'all' && kind !== 'chats') || !results.some(inAllChats)) return results;
    return [...results, { id: ALL_RESULTS, group: 'Commands' as const, label: PALETTE_VIEW.copy.allResults, recency: 0, running: false, run: () => actions.openAllChats(null, undefined, { query: words }) }];
  }, [results, query, recentOnly, chatScope, labelFiltering, kind, actions]);
  // Every chat row wears its one attention state (the sidebar's dot), so no row has an empty gutter.
  const parked = usePrefs((p) => p.parked);
  const failedStarts = useFailedStarts((f) => f.bySession);
  const attentionList = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const snoozes = useIdx((s) => s.snoozes);
  const stateOfChat = useMemo(() => {
    const waiting = new Map(needsYou.map((e) => [e.sessionId, e.waiting]));
    return (x: (typeof sessions)[string]) => {
      const attn = chatAttention({ session: x, waiting: waiting.get(x.id), unread: isUnread({ attention: attentionList }, x.id), parked: parked[x.id] !== undefined, snoozed: snoozes[x.id] !== undefined });
      const worst = attn.state === 'needs_you' ? worstRisk(permissions[x.id]) : null;
      const dot = rowDot({ status: x.status, attn, riskGlyph: attn.reason === 'approve' && worst ? glyphOfRisk(worst) : null, unread: attn.state === 'new_reply', startFailed: failedStarts[x.id] !== undefined, limitTip: undefined, failedLabel: START_FAILURE.copy.sidebarState, lastError: x.lastError ?? null });
      return { dot, needs: attn.state === 'needs_you' && attn.reason !== 'error' };
    };
  }, [needsYou, attentionList, parked, snoozes, permissions, failedStarts]);
  // ticket 935: Enter with nothing to open says so again (the empty note flashes) instead of doing nothing at all.
  const [nudge, setNudge] = useState(0);
  const activeId = rows.some((r) => r.id === active) ? active : rows[0]?.id ?? null;

  // ticket 1178 P6/P7: rows fade out at a scroll edge instead of being cut, and the scrollbar thumb shows only while the list is scrolled or hovered.
  const listBox = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<'start' | 'end' | 'both' | undefined>(undefined);
  const scrollTimer = useRef<number | undefined>(undefined);
  const measureFade = (scrolled = false) => {
    const el = listBox.current;
    if (!el) return;
    const start = el.scrollTop > 1;
    const end = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    const next = start && end ? 'both' : start ? 'start' : end ? 'end' : undefined;
    setFade((f) => (f === next ? f : next));
    if (!scrolled) return;
    el.setAttribute('data-scrolling', '');
    window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => el.removeAttribute('data-scrolling'), RENDERER.paletteScrollbarMs);
  };
  useEffect(() => { if (open) { const t = window.setTimeout(() => measureFade(), RENDERER.paletteMeasureMs); return () => window.clearTimeout(t); } return undefined; }, [open, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // ticket 2048: the list never ends on a heading with no row under it: the box then stops above that heading (read from layout offsets, which the
  // opening animation does not scale). Every row stays a scroll away.
  const emptyStart = !typed && kind === 'all' && !recentOnly && !chatScope;
  useLayoutEffect(() => {
    const el = listBox.current;
    if (!open || !el) return;
    el.style.maxHeight = LIST_MAX;
    const list = el.querySelector<HTMLElement>('[role=listbox]');
    if (!list || el.scrollHeight <= el.clientHeight + 1) return;
    if (emptyStart && fitStep < PALETTE_VIEW.emptyCaps.length - 1) {
      // The last group is the commands; as many as `commandsInView` must be whole above the fold.
      const last = [...list.querySelectorAll<HTMLElement>('[role=group]')].at(-1);
      const seen = last ? [...last.querySelectorAll<HTMLElement>('[role=option]')].slice(0, PALETTE_VIEW.commandsInView).at(-1) : undefined;
      if (seen && seen.offsetTop - list.offsetTop + seen.offsetHeight > el.clientHeight) { setFit({ key: fitKey, step: fitStep + 1 }); return; }
    }
    for (const g of [...list.querySelectorAll<HTMLElement>('[role=group]')].slice(1)) {
      const top = g.offsetTop - list.offsetTop;
      const first = g.querySelector<HTMLElement>('[role=option]');
      if (first && top < el.clientHeight && first.offsetTop - list.offsetTop + first.offsetHeight > el.clientHeight) { el.style.maxHeight = `${top}px`; return; }
    }
  }, [open, rows, fitKey, fitStep, emptyStart]);
  const close = () => { actions.setPaletteOpen(false); setQuery(''); setActive(null); setKind('all'); };
  const pickKind = (k: PaletteKind) => { setKind(k); setActive(null); input.current?.focus(); };
  const run = (id: string, mode: 'default' | 'newWindow' | 'bringHere' | 'column' = 'default') => {
    const it = rows.find((r) => r.id === id);
    // ticket 529: a dimmed command stays in the list with its reason and does nothing (the palette stays open).
    if (it?.disabled) return;
    // "Show N more" opens that kind's filter; the palette stays open with the box focused.
    if (it?.more) {
      // Inside its own filter the row adds a page, and the highlight moves to the first new row.
      if (it.more === kind) { setPaged({ key: pageKey, pages: pages + 1 }); setActive(inFilter[tuned('paletteResults') * pages]?.id ?? null); }
      else { setKind(it.more); setActive(null); }
      input.current?.focus();
      return;
    }
    close();
    if (mode === 'default') hintShortcut(it?.keys, it?.label ?? '');
    if (mode === 'newWindow' && it?.runNewWindow) it.runNewWindow();
    else if (mode === 'bringHere' && it?.runBringHere) it.runBringHere();
    else if (mode === 'column' && it?.runInColumn) it.runInColumn();
    else it?.run();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const ev = e.nativeEvent;
    // Tab / Shift+Tab move through the kind filters; focus stays in the box.
    if (e.key === 'Tab' && !e.altKey && !e.metaKey && !e.ctrlKey && drawnKinds.length > 1 && !recentOnly && !chatScope) {
      e.preventDefault();
      const i = drawnKinds.indexOf(kind);
      pickKind(drawnKinds[(i + (e.shiftKey ? -1 : 1) + drawnKinds.length) % drawnKinds.length]!);
      return;
    }
    if (hitShortcut(ev, 'palette.move')) { e.preventDefault(); setActive(moveActive(rows, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (hitShortcut(ev, 'palette.openNewWindow') && activeId) { e.preventDefault(); run(activeId, 'newWindow'); }
    else if (hitShortcut(ev, 'palette.bringHere') && activeId) { e.preventDefault(); run(activeId, 'bringHere'); }
    else if (hitShortcut(ev, 'palette.openInColumn') && activeId) { e.preventDefault(); run(activeId, 'column'); }
    else if (hitShortcut(ev, 'palette.open') && activeId) { e.preventDefault(); run(activeId, 'default'); }
    else if (hitShortcut(ev, 'palette.open')) { e.preventDefault(); setNudge((n) => n + 1); }
    else if (hitShortcut(ev, 'palette.close')) { e.preventDefault(); e.stopPropagation(); close(); }
  };

  // ticket 2043: with the sidebar docked the box starts where the reading column does, so the sidebar stays clear.
  const sidebarPx = useIdx((s) => (s.sidebarOpen && windowW >= LAYOUT.sidebar.narrowBelow ? sidebarWidthFor(s.sizes.sidebar, windowW) : 0));
  const F = PALETTE_VIEW.frame;
  const left = sidebarPx === 0 ? null : Math.round(Math.max(F.edgePx, Math.min(sidebarPx + (windowW - sidebarPx - F.sheetGutterPx - F.columnPx) / 2, windowW - F.widthPx - F.edgePx)));
  return (
    <>
        <Dialog open={open} onOpenChange={(o) => !o && close()} title={scope === 'chat' ? CHAT_MENU.paletteChat : scope === 'switch' ? 'Switch project or chat' : scope === 'projects' ? 'Go to a project' : 'Search'} hideTitle placement="palette" className={cn('max-w-palette ![background-color:var(--idx-popover)] ![backdrop-filter:none]', left !== null && '!justify-self-start')} {...(left === null ? {} : { style: { marginLeft: `calc(${left}px - 1rem)` } })} initialFocusRef={input}>
      <div className={cn('mx-2 flex h-13 shrink-0 items-center gap-3 px-2', !filtersShown && 'border-b border-separator')}>
        {/* The in: / cli: prefixes are said where the search starts. */}
        <Tooltip label={`${SEARCH.copy.howItMatches} ${PALETTE_VIEW.copy.prefixesTip}`}>
          <span data-testid="palette-prefixes" className="grid shrink-0 place-items-center"><Search aria-hidden className="size-icon text-subtle-foreground" /></span>
        </Tooltip>
        <input ref={input} aria-label={prompt} placeholder={prompt} aria-description={PALETTE_VIEW.copy.prefixesTip}
          aria-controls={LIST_ID} aria-activedescendant={activeId ? optionDomId(LIST_ID, activeId) : undefined}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
          className="min-h-control-xs min-w-0 flex-1 rounded-sm bg-transparent text-read outline-none focus-ring placeholder:text-muted-foreground" />
        <Kbd keys="esc" className={FOOT_KEY} />
      </div>
      {filtersShown ? (
        <div data-testid="palette-kinds" className="mx-2 flex h-11 shrink-0 items-center border-b border-separator px-1">
          <Segmented label={PALETTE_VIEW.copy.filters} value={kind} onValueChange={pickKind}
            options={drawnKinds.map((k) => ({ value: k, label: typed ? PALETTE_VIEW.copy.counted(PALETTE_VIEW.copy.kinds[k], perKind[k] ?? 0) : PALETTE_VIEW.copy.kinds[k], hint: k === 'all' ? PALETTE_VIEW.copy.prefixesTip : PALETTE_VIEW.copy.kindKeys, keys: 'tab', testId: `palette-kind-${k}` }))} />
        </div>
      ) : null}
      <div data-testid="palette-list" ref={listBox} data-fade={fade} onScroll={() => measureFade(true)} className="scroll-reveal edge-fade-y min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ maxHeight: LIST_MAX }}>
        {rows.length === 0 && query.trim() ? (
          <div key={nudge} data-testid="palette-empty" data-nudge={nudge > 0 || undefined} className="px-4 py-2 motion-safe:data-nudge:animate-fade-in">
            <EmptyState compact icon={SearchX} title={ACTION_COPY.noMatch(PALETTE_VIEW.copy.noMatchNoun[kind], query)} description={kind === 'all' ? `${SETTINGS_SEARCH.copy.paletteEmptyHint} ${SEARCH.copy.notSearched}` : PALETTE_VIEW.copy.onlyKind(PALETTE_VIEW.copy.kinds[kind])} />
          </div>
        ) : (
        <Listbox id={LIST_ID} label="Results" titleFirst activeId={activeId} onActiveChange={setActive} onSelect={run} emptyText={PALETTE_VIEW.copy.noneYet(PALETTE_VIEW.copy.noMatchNoun[kind])} className="px-2 py-0"
          options={rows.map((r, at) => {
            // Its own group with no heading: it is the end of the list, not one of the commands.
            // "Show N more" and the All chats door are quiet lines in the title column, so neither reads as a result.
            if (r.id === ALL_RESULTS || r.more) return { id: r.id, label: r.label, group: r.more ? headingOf(r) : '', quiet: rows[at - 1]?.more ? 'next' : 'first', icon: <span aria-hidden className="w-3 shrink-0" /> };
            const chat = r.sessionId ? sessions[r.sessionId] : undefined;
            // ticket 2043: a chat that waits on you, works or has a new reply wears its mark (the sidebar's one map); a quiet one leaves the cell empty, so titles keep one edge.
            const state = chat ? stateOfChat(chat) : null;
            const mark = state && !state.dot.hollow ? rowMarkKind(state.dot.kind) : null;
            const SettingIcon = r.settingIcon;
            const icon: ReactNode = r.id.startsWith('project:') && projects[r.id.slice(8)] ? <PlaceIcon project={projects[r.id.slice(8)]} className="size-icon-sm" />
              : SettingIcon ? <SettingIcon aria-hidden className="size-icon-sm" />
              : state && mark ? <RowMark kind={mark} label={state.dot.label} />
              : null;
            // The project and the agent mark are columns at the right (every chat has its mark), then the age.
            const columns = r.project === undefined ? undefined : (
              <>
                <span data-palette-project className="w-50 shrink-0 text-right type-meta [overflow-wrap:anywhere] text-subtle-foreground group-aria-selected/opt:text-muted-foreground">{r.project}</span>
                <span data-palette-agent className="grid w-3 shrink-0 place-items-center">{chat ? <CliMark session={chat} surface="panel" bare /> : null}</span>
                <span data-option-meta className="min-w-7 shrink-0 text-right type-meta whitespace-nowrap tabular-nums text-subtle-foreground group-aria-selected/opt:text-muted-foreground [&_*]:type-meta [&_*]:text-inherit">{r.meta}</span>
              </>
            );
            return { id: r.id, label: r.label, group: headingOf(r), wrap: true, icon: <span data-palette-icon className="grid w-3 shrink-0 place-items-center">{icon}</span>, ...(state?.needs ? { trail: <span data-palette-needs className="sidebar-state text-attn-text">{WORDS.state.needs}</span> } : {}), ...(columns ? { aside: columns } : r.meta ? { aside: <span data-option-meta className="shrink-0 text-right type-meta whitespace-nowrap text-muted-foreground">{r.meta}</span> } : {}), ...(r.hint ? { description: r.hint } : {}), ...(r.keys ? { keys: r.keys } : {}), ...(hitTag(r) ? { tag: hitTag(r) } : {}), ...(r.marks ? { marks: r.marks } : {}), ...(r.snippet ? { second: { text: r.snippet.text, ...(r.snippet.marks ? { marks: r.snippet.marks } : {}) } } : {}), ...(r.disabled ? { disabled: true } : {}) };
          })} />
        )}
      </div>
      <footer className="mx-2 mt-2 flex h-9 shrink-0 flex-nowrap items-center gap-4 border-t border-separator px-2 pt-1 text-caption whitespace-nowrap text-subtle-foreground">
        <span className="flex items-center gap-1"><Kbd keys="up" className={FOOT_KEY} /><Kbd keys="down" className={FOOT_KEY} />{PALETTE_VIEW.copy.footer.move}</span>
        <span className="flex items-center gap-1"><Kbd keys="enter" className={FOOT_KEY} />{PALETTE_VIEW.copy.footer.open}</span>
        {rows.find((r) => r.id === activeId)?.runInColumn ? <span data-testid="palette-beside" className="flex items-center gap-1"><Kbd keys={shortcutInfo('palette.openInColumn').keys[0]!} className={FOOT_KEY} />{PALETTE_VIEW.copy.footer.beside}</span> : null}
        {!recentOnly && !chatScope && drawnKinds.length > 1 ? <span className="flex items-center gap-1"><Kbd keys="tab" className={FOOT_KEY} />{PALETTE_VIEW.copy.footer.filter}</span> : null}
        <span data-testid="palette-count" role="status" className="sr-only">{PALETTE_VIEW.copy.count(counts)}</span>
      </footer>
      {searching || indexNote ? (
        <p data-testid={searching ? 'palette-searching' : 'palette-index-note'} className="shrink-0 truncate px-4 pb-2 text-caption text-subtle-foreground">{searching ? SEARCH.copy.searching : indexNote}</p>
      ) : <div aria-hidden className="h-2 shrink-0" />}
    </Dialog>
    {handoff.dialog}
    </>
  );
}
