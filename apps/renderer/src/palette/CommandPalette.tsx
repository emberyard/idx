import { ACTION_COPY, ALL_CHATS, APPROVAL_RISK, ATTENTION_STATE, CLI_MARK, GLOSSARY, LIBRARY, OUTSIDE_CHATS, OUTPUTS, parseSearchQuery, revealInFolderLabel, splitLabelFilters, labelsMatch, CHAT_OPTIONS, CHAT_STOP, CHAT_WIDTH, CHAT_WIDTH_IDS, DETAIL_LEVEL, DETAIL_LEVEL_IDS, NEEDS_YOU, OPEN_LINKS, SIDEBAR_NAV, SUBAGENT_BOARD } from '#config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { useSubagentBoard } from '../subagents/boardStore';
import { openLastTheOtherWay } from '../links/openLink';
import { useClosingHelp } from '../chat/stopChat';
import { buildChatActions, chatFacts } from '../chat/chatActions';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { cycleChatWidth, setChatWidth, currentChatWidth } from '../lib/readingWidth';
import { cycleChatDetailLevel, setAllFolds, setChatDetailLevel } from '../chat/detailLevel';
import { buildTimeline } from '../chat/timeline';
import { openYantraPicker, useYantraFound } from '../yantra-import/YantraPicker';
import { APP_MEMORY, keysFor, GUIDE, PROJECT_CLOSE, LAYOUT, LIST_CAPS, RENDERER, SEARCH, type ShortcutId, shortcutInfo, TERMINAL, TERMINAL_CHATS, TERMINAL_COPY, YANTRA_IMPORT, TIME_LEDGER, SIMPLER, USAGE_PAGE, LESSONS } from '#config';
import { isGuideOn, labs } from '../store/labs';
import { CAPABILITIES_PAGE } from '@idx/protocol/config-default-on';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import { openCompare } from '../compare/CompareDialog';
import { openLessons } from '../lessons/lessonsUi';
import { usePrefs, tuned } from '../theme/prefs';

import type { RecallHit, SessionSearchHit, TerminalChat } from '../host/rpc';
import { PALETTE_MATCH, RECALL, RECALL_CLI_NAMES, SETTINGS_SEARCH } from '#config';
import { folderName, openPastChat, shortDate } from '../recall/pastChat';
import { compactTime, formatAge, uiPlatform } from '../lib/format';
import { Age } from '../sidebar/marks';
import { iconNameOf } from '../settings/settingsIndex';
import { navIcon } from '../settings/navIcons';
import { useOpenSetting, useSettingSearch } from '../settings/useSettingSearch';
import { StatusGlyph } from '../ui';
import { useNeedsYouList } from '../store/attention';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { listGlyph } from '../sidebar/marks';
import { glyphFor } from '../sidebar/status';
import { preload } from '../host/preload';
import { hitShortcut, runShortcut } from '../keys/shortcuts';
import { openShortcutsGuide } from '../keys/guideStore';
import { openInAppGuide } from '../guide/guideStore';
import { hintShortcut } from '../keys/hints';
import { focusGroupNow } from '../app/useGlobalShortcuts';
import { useAskStop } from '../composer/useRequestStop';
import { Search, SearchX } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { copyTerminalOutput, saveTerminalOutput, useOptionalTerminalRegistry } from '../terminal';
import { useTryHideRev } from '../compare/tryHide';
import { activityAt, isListedSession, isProjectBusy, isQuickChat, isSandbox, placeOf, poppedSession, projectLabel, SANDBOX_LABEL, SANDBOX_PLACE, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { placeNoun, placeTargets, projectPaletteRows } from '../shell/placeMenu';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useTheme } from '../theme/theme';
import { REVIEW } from '@idx/protocol/config-review';
import { openSheet as openShipSheet } from '../ship/shipStore';
import { Dialog, EmptyState, Kbd, Listbox, moveActive, optionDomId, toast } from '../ui';
import { refreshFrecency, useFrecencyScores } from '../store/frecency';
import { distinctHint, dropLoneHeadings, foldHitsIntoChats, fullTitle, headingOf, inDrawnOrder, oncePerChat, type PaletteItem, rankPalette } from './palette';
import { shortPath } from '../browse/Browser';
import { distinctChatLabel } from '../store/chatTitles';
import { type ArchiveEntry, matchesArchive, reasonText } from '../archive/entries';
import { type ArchiveData, loadArchive, useArchiveOps } from '../archive/useArchive';
import { CliMark } from '../ui/CliMark';
import { TILES } from '@idx/protocol/config-tiles';
import { runTileCommand } from '../store/tiles';

const LIST_ID = 'palette-list';
/** ticket 1327: a row's tag, with the count when it stands for several hits in one chat ("Archived · 3 matches"); a chat row says even one, since its Messages row is gone. */
const hitTag = (r: PaletteItem): string => [r.tag, r.repeats && (r.repeats > 1 || r.group === 'Chats') ? SEARCH.copy.sameLine(r.repeats) : ''].filter(Boolean).join(' · ');
const clipLine = (s: string | undefined): string => {
  if (!s) return '';
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 40 ? `${one.slice(0, 40)}…` : one;
};
/** The Inbox's old name: typing it still finds it. */
const INBOX_ALIASES = 'home';
/** D1: how ⌘K labels a quick chat (it has no strip tab). */
export const SANDBOX_CHAT_HINT = SANDBOX_PLACE;
/** ticket 108: a sandbox project's hint (its folder path is the app's, so it says what it is instead). */
export const SANDBOX_PROJECT_HINT = SANDBOX_LABEL;

export function CommandPalette() {
  const yantra = useYantraFound(); // ticket 114 (temporary)
  const open = useIdx((s) => s.paletteOpen);
  const scope = useIdx((s) => s.paletteScope);
  const recentOnly = scope === 'recent' || scope === 'switch' || scope === 'projects';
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

  // ticket 174: archived items are hidden everywhere else; ⌘K finds them (tagged Archived) and Enter restores and opens one.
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
    const projectItems = shownProjects.map((p): PaletteItem => ({
      id: `project:${p.id}`, group: 'Projects', label: projectLabel(p),
      hint: isQuickChat(p) ? SANDBOX_CHAT_HINT : isSandbox(p) ? SANDBOX_PROJECT_HINT : (nameCount.get(projectLabel(p)) ?? 0) > 1 ? shortPath(p.path) : '',
      match: p.path, recency: p.lastOpenedAt, ...(fre ? { frecency: fre.project[p.id] ?? 0 } : {}),
      running: ['needs_you', 'working'].includes(isProjectBusy(st, p.id) ?? ''),
      run: () => void actions.openChat(p.id),
      runNewWindow: () => void actions.openProjectWindow(p.id),
      runBringHere: () => void actions.bringProjectHere(p.id),
    }));
    // Same rule as Home: sessions of archived projects are not offered (opening one would un-archive it).
    // ticket 76: fifty chats called "hi" are told apart by their first prompt, else by when they were last used.
    const secondary = distinctChatLabel(listed);
    // ticket 935: chats are drawn under their project, so the row keeps one hint (what tells it apart, never its own title again) and its
    // age in the sidebar's own form, from the same time the sidebar counts from. The project's name stays searchable.
    const now = Date.now();
    // The age column already says when; a "Today 08:01" telling same-titled chats apart is left out (the project heading tells them apart).
    const tellApart = (x: (typeof listed)[number]): string => { const t = secondary.get(x.id); return t && t !== compactTime(x.lastEventAt, now) ? t : x.preview ?? ''; };
    const sessionItems = listed.map((x): PaletteItem => ({
      id: `session:${x.id}`, group: 'Chats', label: fullTitle(sessionLabel(x), x.preview), recency: activityAt(x), sessionId: x.id, ...(fre ? { frecency: fre.chat[x.id] ?? 0 } : {}),
      heading: isQuickChat(projects[x.projectId]) || !projects[x.projectId] ? PALETTE_MATCH.copy.chatsNoProject : PALETTE_MATCH.copy.chatsIn(projectLabel(projects[x.projectId]!)),
      hint: distinctHint(fullTitle(sessionLabel(x), x.preview), x.smart?.summary || tellApart(x)),
      loneHint: [placeOf(projects[x.projectId]), distinctHint(fullTitle(sessionLabel(x), x.preview), x.smart?.summary || tellApart(x))].filter(Boolean).join(' · '),
      match: [placeOf(projects[x.projectId]), x.kind, x.model ?? '', x.smart?.summary, ...(x.smart?.tags ?? [])].filter(Boolean).join(' '),
      meta: <Age at={activityAt(x)} now={now} />,
      running: x.status === 'working' || x.status === 'needs_you',
      run: () => {
        // ticket 7: a chat popped out into its own window is focused there, never reopened here.
        const popped = poppedSession(store.getState(), x.projectId, x.id);
        if (popped) { void preload().views.focus(popped.id); return; }
        // ticket 76: the one open rule (focus the window that has it, else here / a new window).
        void actions.openChat(x.projectId, x.id);
      },
      runNewWindow: () => void actions.popOut({ kind: 'session', projectId: x.projectId, ref: { sessionId: x.id } }),
      runBringHere: () => void actions.openChat(x.projectId, x.id, 'bringHere'),
      ...(x.projectId === st.activeProjectId && st.columnFit >= 2 ? { runInColumn: () => actions.openInColumn(x.id) } : {}),
    }));
    // ticket 1163: every chat that needs you, from the one Needs you list (the sidebar group, the header count and the Inbox read the same list).
    const needsYouItems = needsYou.map((e): PaletteItem => {
      const x = e.session;
      const worst = e.waiting.cause === 'permission' ? worstRisk(e.waiting.requests) : null;
      const word = e.waiting.cause === 'permission' ? (worst ? APPROVAL_RISK[worst].label : PHONE_V2.copy.risk.medium) : e.waiting.cause === 'question' ? PHONE_V2.copy.risk.question : ATTENTION_STATE.reasons.error.word;
      return {
        id: `needs-you:${e.sessionId}`, group: 'Needs you', label: sessionLabel(x), recency: Number.MAX_SAFE_INTEGER - e.since, sessionId: x.id, running: true,
        glyph: { kind: worst ? listGlyph(glyphOfRisk(worst)) : e.waiting.cause === 'error' ? 'error' : e.waiting.cause === 'question' ? 'input' : 'approval', label: NEEDS_YOU.label },
        hint: e.waiting.attention?.summary ?? placeOf(projects[e.projectId]),
        match: `${NEEDS_YOU.label} ${placeOf(projects[e.projectId])} ${word}`,
        meta: <span data-testid="palette-needs-you" data-session={x.id} className="inline-flex items-center gap-1">{e.waiting.cause === 'error' ? null : <><span data-risk-word>{word}</span><span aria-hidden>·</span></>}<Age at={e.since} now={now} what="Waiting since" /></span>,
        run: () => {
          const popped = poppedSession(store.getState(), x.projectId, x.id);
          if (popped) { void preload().views.focus(popped.id); return; }
          void actions.openChat(x.projectId, x.id);
        },
      };
    });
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
    // ticket 632 (menus audit): like the chat menus, only what can work now is listed.
    })).filter((a) => !a.disabled).flatMap((a): PaletteItem[] => ((a.id === 'snoozeChat' || a.id === 'putAway') && a.submenu
      // ticket 698: the palette has no submenus: one command per Snooze choice ("Snooze: 1 hour"), each running that preset.
      ? a.submenu.flatMap((e) => (e.kind === 'item' ? [{ id: `cmd:chat.${a.id}.${e.id}`, group: 'Commands' as const, label: `${a.label}: ${e.label}`, recency: 0, running: false, run: e.onSelect }] : []))
      : [{ id: `cmd:chat.${a.id}`, group: 'Commands' as const, label: a.label, recency: 0, running: false, run: a.run,
      ...(a.keys ? { keys: a.keys } : {}), ...(a.description ? { hint: a.description } : {}), ...(a.disabled ? { disabled: true } : {}) }])) : [];
    const commands = [
      sc('chat.new', 'New chat', () => void actions.newChat()),
      // ticket 1166: ship from the chat in front. Both only open the sheet (the Changes view's ship bar, or under the latest card); nothing is committed or sent from here.
      ...(frontChat ? [
        cmd('ship.commit', REVIEW.copy.card.commit, () => { openShipSheet(frontChat, 'commit'); actions.openPanel('diff'); }),
        cmd('ship.pr', REVIEW.copy.card.openPullRequest, () => { openShipSheet(frontChat, 'ship'); actions.openPanel('diff'); }),
      ] : []),
      sc('projects.go', 'Projects', () => actions.openProjects()),
      // The Inbox is where a window lands; the old word "home" still finds it.
      { ...sc('inbox.go', shortcutInfo('inbox.go').label, () => actions.openHome()), match: INBOX_ALIASES },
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
      sc('sidebar.toggle', 'Toggle sidebar', () => actions.toggleSidebar()),
      sc('panel.toggle', 'Toggle right panel', () => actions.togglePanel()),
      sc('panel.maximize', 'Maximize or restore the right panel', () => actions.toggleMaximizePanel()),
      ...(active ? [sc('drawer.toggle', 'Toggle terminal drawer', () => actions.toggleDrawer())] : []),
      sc('composer.focus', 'Focus the message box', () => actions.focusComposer()),
      // Effort is a command, not a chip. Each level sets the next reply.
      cmd('composer.effort.default', `Effort: ${CHAT_OPTIONS.effortDefault}`, () => void actions.setChatOptions({ effort: null })),
      ...CHAT_OPTIONS.effortLevels.map((l) => cmd(`composer.effort.${l.id}`, `Effort: ${l.label}`, () => void actions.setChatOptions({ effort: l.id }))),
      // The CLI is fixed once a chat has started. Before the first send, each account is a row.
      ...(!activeSession ? st.profiles.map((p) => cmd(`composer.cli.${p.id}`, `agent: ${p.label}`, () => actions.setDraftProfile(p.id))) : []),
      cmd('composer.options', 'Chat options', () => document.querySelector<HTMLElement>('[data-testid="chat-settings-chip"]')?.click()),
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
      cmd('outputs', OUTPUTS.copy.command, () => actions.openOutputs(active?.id ?? null)),
      cmd('all-quick-chats', 'All chats with no project…', () => actions.openBrowser({ kind: 'chats', projectId: null })),
      ...(active ? [cmd('all-chats', `All chats in ${projectLabel(active)}…`, () => actions.openBrowser({ kind: 'chats', projectId: active.id }))] : []),
      // ticket 294: the link last opened, the other way (built-in browser <-> your browser).
      cmd('open-link-other', OPEN_LINKS.copy.paletteOther, () => { if (!openLastTheOtherWay()) toast({ title: OPEN_LINKS.copy.paletteNone }); }),
      sc('panel.files', shortcutInfo('panel.files').label, () => actions.openPanel('files')),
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
      sc('settings.open', 'Open settings', () => actions.openSettings()),
      cmd('capabilities', CAPABILITIES_PAGE.palette, () => actions.openSettings('capabilities')),
      // ticket 1165: Activity (limits, cost, scheduled work, time) and Past chats are places; "Usage", "Time ledger" and "Archive" below open them too.
      sc('activity.go', 'Activity', () => actions.openActivity()),
      cmd('memory', APP_MEMORY.copy.pageTitle, () => actions.openMemory()),
      cmd('scheduled', SCHEDULES.copy.palette, () => actions.openScheduled()),
      { ...cmd('past-chats', RECALL.page.title, () => actions.openProjects('past')), hint: RECALL.page.paletteHint, match: RECALL.page.paletteMatch }, // ticket 1405
      // ticket 522: the lessons ledger (Labs ▸ Lessons), on demand only.
      ...(labs.allows(LESSONS.labId, { projectId: st.activeProjectId }) ? [{ ...cmd('lessons', LESSONS.copy.palette, openLessons), hint: LESSONS.copy.paletteHint }] : []),
      // ticket 732: the time ledger's view.
      cmd('time-ledger', TIME_LEDGER.copy.paletteCommand, () => actions.openActivity('time')),
      // ticket 747: the Usage page (Labs `usage.page`).
      ...(labs.allows(USAGE_PAGE.labId) ? [cmd('usage-page', USAGE_PAGE.copy.paletteCommand, () => actions.openActivity())] : []),

      // ticket 167: every key-only action has a click path: the guide, reopen-closed and find-in-transcript were menu/key only.
      sc('shortcuts.guide', 'Keyboard shortcuts', () => openShortcutsGuide(focusGroupNow(store.getState()))),
      ...(isGuideOn() ? [cmd('guide', GUIDE.palette, () => openInAppGuide())] : []),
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
    // ticket 1163: a waiting chat is listed once, in Needs you, not again under its project's Chats.
    const waitingIds = new Set(needsYou.map((e) => e.sessionId));
    return recentOnly ? [...projectItems, ...sessionItems] : [...needsYouItems, ...projectItems, ...sessionItems.filter((i) => !(i.sessionId && waitingIds.has(i.sessionId))), ...commands];
    // `open`: the active project/session are read from the store each time the palette opens.
  }, [open, recentOnly, scope, openByWindow, myWindow, projects, sessions, needsYou, store, actions, setTheme, yantra, archiveCount, handoff.confirm, makeChatOps, closingHelp, askStop, fre, hideRev]);
  const prompt = scope === 'projects' ? 'Go to a project (recent first)' : scope === 'switch' ? 'Switch to a project or chat' : recentOnly ? 'Open a recent project or chat' : 'Search projects, chats and commands';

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
    if (!open || labelFiltering || q.length < SEARCH.minQueryChars) { setHits([]); return; }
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
  }, [client, open, query, labelFiltering]);
  // ticket 920: Past chats: every CLI's saved chats on this Mac (one row per chat, repeats folded), from the host's own read-only index.
  const [past, setPast] = useState<RecallHit[]>([]);
  useEffect(() => {
    const q = parsed.text.trim();
    if (!open || labelFiltering || q.length < SEARCH.minQueryChars) { setPast([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      client.call('recall.search', { query: q, limit: LIST_CAPS.palette['Past chats'], ...(parsed.clis[0] && parsed.clis[0] in RECALL_CLI_NAMES ? { cli: parsed.clis[0] as RecallHit['cli'] } : {}), ...(parsed.projects[0] ? { folder: parsed.projects[0] } : {}) })
        .then((h) => { if (live) setPast(Array.isArray(h) ? h : []); }, () => { if (live) setPast([]); });
    }, SEARCH.debounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [client, open, parsed, labelFiltering]);
  // ticket 700: while the index is first being built, say so (older chats may be missing from the results).
  const [indexNote, setIndexNote] = useState<string | null>(null);
  useEffect(() => {
    if (!open || query.trim().length < SEARCH.minQueryChars) { setIndexNote(null); return; }
    let live = true;
    Promise.all([
      client.call('search.status', {}).catch(() => null),
      client.call('recall.status', {}).catch(() => null),
    ]).then(([search, recall]) => {
      if (!live) return;
      if (search?.state === 'building') setIndexNote(SEARCH.copy.paletteBuilding(search.indexed, search.total));
      else if (recall && recall.enabled === false) setIndexNote(LIBRARY.copy.indexOff);
      else if (recall && recall.state === 'building') setIndexNote(LIBRARY.copy.recallBuilding);
      else setIndexNote(null);
    });
    return () => { live = false; };
  }, [client, open, query]);
  const messageItems = useMemo(() => hits.flatMap((h): PaletteItem[] => {
    const around = [clipLine(h.before), clipLine(h.after)].filter(Boolean).join(' · ');
    const marks = h.matches.length > 0 ? h.matches : [[h.matchStart, h.matchLength] as [number, number]];
    // ticket 716: a hit in a chat started elsewhere (not a chat of this app yet): Enter opens Started elsewhere with that chat's preview.
    if (h.outside) {
      const o = h.outside;
      return [{
        id: `outside:${h.messageId}`, group: 'Messages', label: h.snippet, marks, title: o.title || OUTSIDE_CHATS.copy.untitled, chatKey: `outside:${o.cli}:${o.nativeId}`,
        tag: OUTSIDE_CHATS.copy.paletteHit(CLI_MARK.names[o.cli]),
        hint: [placeOf(projects[h.projectId]), around].filter(Boolean).join(' · '), meta: formatAge(Date.now() - h.ts),
        recency: h.ts, running: false, run: () => actions.openImport(h.projectId, { cli: o.cli, nativeId: o.nativeId }),
      }];
    }
    if (h.source === 'memory' || h.memoryId) {
      return [{
        id: `memory:${h.memoryId ?? h.messageId}`, group: 'Messages', label: h.snippet, marks, tag: LIBRARY.copy.memoryTag, title: h.title || LIBRARY.copy.memoryTag,
        hint: around, meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => {
          if (projects[h.projectId]) void actions.openProject(h.projectId);
          else { toast({ title: LIBRARY.copy.memoryMissing }); actions.openSettings('connections'); }
        },
      }];
    }
    if (h.source === 'output' || h.outputId) {
      return [{
        id: `output:${h.outputId ?? h.messageId}`, group: 'Messages', label: h.snippet, marks, tag: LIBRARY.copy.outputTag, title: h.title || LIBRARY.copy.outputTag,
        hint: around, meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => actions.openOutputs(h.projectId === LIBRARY.noProject ? null : h.projectId, h.outputId ?? null),
      }];
    }
    if (h.past) {
      const pastHit = h.past;
      return [{
        id: `past-line:${pastHit.id}:${pastHit.seq}`, group: 'Messages', label: h.snippet, marks, title: h.title || OUTSIDE_CHATS.copy.untitled, chatKey: `past:${pastHit.id}`,
        hint: around, meta: formatAge(Date.now() - h.ts), recency: h.ts, running: false,
        run: () => openPastChat(pastHit.id, pastHit.seq, parsed.text),
      }];
    }
    const session = sessions[h.sessionId];
    const archivedEntry = session ? undefined : archive?.entries.find((e) => e.key === `session:${h.sessionId}`);
    const chat = session ?? archivedEntry?.session;
    if (!chat && !archivedEntry) return [];
    const where = session ? placeOf(projects[h.projectId]) : archivedEntry!.where;
    const chatName = chat ? fullTitle(sessionLabel(chat), chat.preview) : archivedEntry!.title;
    const projectName = projects[h.projectId] ? projectLabel(projects[h.projectId]) : where;
    const reveal = () => actions.revealMessage({ projectId: h.projectId, sessionId: h.sessionId, messageId: h.messageId, ts: h.ts, term: parsed.text });
    return [{
      // ticket 935: the chat it is in (and its project) is the hint; the agent name on every row said nothing the chat's own mark does not.
      // ticket 1327: two lines: the chat's name, then the matching text.
      id: `message:${h.messageId}`, group: 'Messages', label: h.snippet, marks, title: chatName, chatKey: `session:${h.sessionId}`, ...(archivedEntry ? { tag: GLOSSARY.archive } : {}),
      hint: around || (projectName !== chatName ? projectName : where !== chatName ? where : ''), meta: formatAge(Date.now() - h.ts),
      ...(session ? { sessionId: session.id } : {}),
      recency: h.ts, running: false,
      run: archivedEntry ? () => void archiveOps.restore([archivedEntry]).then((done) => { if (done.length > 0) return reveal(); return undefined; }) : () => void reveal(),
    }];
  }), [hits, sessions, projects, actions, archive, archiveOps, parsed.text]);
  const pastItems = useMemo(() => {
    const now = Date.now();
    // A line already shown under Messages covers that chat, so the folded row is left out.
    const shown = new Set<string>();
    for (const h of hits) {
      shown.add(h.sessionId);
      if (h.past) shown.add(h.past.id);
    }
    return past.filter((p) => !(shown.has(p.id) || (p.held && shown.has(p.held.sessionId)))).map((p): PaletteItem => ({
      id: `past:${p.id}`, group: 'Past chats', label: p.snippet, title: p.title || OUTSIDE_CHATS.copy.untitled, chatKey: `past:${p.id}`, ...(p.matches.length > 0 ? { marks: p.matches } : {}),
      tag: [RECALL_CLI_NAMES[p.cli], p.agent ? RECALL.copy.agentTag : '', p.repeats.length ? RECALL.copy.repeats(p.repeats.length) : ''].filter(Boolean).join(' · '),
      // When and where first (they survive a narrow row), then the title (left out when it is just the snippet's start). Repeats ride in the tag.
      hint: [shortDate(p.updatedAt, now), p.folder ? folderName(p.folder) : ''].filter(Boolean).join(' · '),
      recency: p.updatedAt, running: false,
      // Held by a chat here: open that chat at the message; otherwise the read-only reader, at the message.
      run: p.held
        ? () => { const h = p.held!; if (h.messageId) void actions.revealMessage({ projectId: h.projectId, sessionId: h.sessionId, messageId: h.messageId, ts: p.ts, term: parsed.text }); else void actions.openChat(h.projectId, h.sessionId); }
        : () => openPastChat(p.id, p.seq, parsed.text),
    }));
  }, [past, hits, actions, parsed.text]);
  // ticket 63: recent Claude Code chats started in a terminal (in known projects), offered to open here.
  const [terminalChats, setTerminalChats] = useState<TerminalChat[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    client.call('session.terminalChats', { recentOnly: true, limit: TERMINAL_CHATS.paletteLimit })
      .then((list) => { if (live) setTerminalChats(Array.isArray(list) ? list : []); }, () => { if (live) setTerminalChats([]); });
    return () => { live = false; };
  }, [client, open]);
  const terminalItems = useMemo(() => {
    const now = Date.now();
    return terminalChats.map((t): PaletteItem => ({
      id: `terminal:${t.providerSessionId}`, group: 'From terminal', label: t.title || 'Untitled chat',
      hint: placeOf(projects[t.projectId]), meta: formatAge(now - t.lastModified), recency: t.lastModified, running: false,
      run: () => void actions.openTerminalChat(t),
    }));
  }, [terminalChats, projects, actions]);
  const archivedItems = useMemo(() => (query.trim() ? (archive?.entries ?? []).filter((e) => matchesArchive(e, query)).map((e: ArchiveEntry): PaletteItem => ({
    id: `archived:${e.key}`, group: 'Archive', label: e.title, tag: GLOSSARY.archive,
    hint: `${e.where} · ${reasonText(e, archive?.idleDays)} · Enter restores`, recency: e.archivedAt ?? e.lastAt, running: false,
    run: () => void archiveOps.restore([e], { open: true }),
  })) : []), [archive, query, archiveOps]);
  // ticket 935: Settings pages and single settings, by name or a plainer word ("zoom", "theme"), with the value each has now.
  const settingHits = useSettingSearch(rankQuery, SETTINGS_SEARCH.paletteLimit, open && !recentOnly && !labelFiltering);
  const openSetting = useOpenSetting();
  const settingItems = useMemo(() => settingHits.map((r): PaletteItem => ({
    id: `setting:${r.entry.id}`, group: 'Settings', label: r.entry.title, ...(r.where ? { hint: r.where } : {}), score: r.score, settingIcon: navIcon(iconNameOf(r.entry)),
    // The value is set apart from the trail, so "Appearance  Auto" never reads as one phrase.
    ...(r.value ? { meta: <span data-setting-value className="text-muted-foreground">{r.value}</span> } : {}),
    recency: 0, running: false, run: () => openSetting(r.entry),
  })), [settingHits, openSetting]);
  const ranked = useMemo(() => (labelFiltering
    ? items.filter((i) => i.group === 'Chats' && labelsMatch(sessions[i.id.slice('session:'.length)]?.labels, lf))
    : [...items, ...settingItems, ...terminalItems, ...archivedItems]), [items, settingItems, terminalItems, archivedItems, labelFiltering, lf, sessions]);
  // ticket 76: no query = a few of each group (hundreds of chats never push Commands out); the footer says how many more.
  // ticket 935: in the order drawn (each heading once), so the arrow keys walk the list top to bottom.
  const results = useMemo(() => {
    const top = rankPalette(ranked, rankQuery, Date.now(), tuned('paletteResults'), { ...LIST_CAPS.palette, 'Needs you': Number.POSITIVE_INFINITY });
    // A matching line stays even when the chat row is already listed: the line opens that message.
    // ticket 1327: a chat is one row per group. A chat listed under Chats carries its hits as a count; the rest are one Messages row per chat, folded before the cap so the cap counts rows drawn.
    const folded = foldHitsIntoChats(top, messageItems);
    return inDrawnOrder(dropLoneHeadings([...folded.top, ...folded.hits.slice(0, LIST_CAPS.palette.Messages), ...oncePerChat(pastItems).slice(0, LIST_CAPS.palette['Past chats'])]));
  }, [ranked, rankQuery, messageItems, pastItems]);
  // ticket 935: Enter with nothing to open says so again (the empty note flashes) instead of doing nothing at all.
  const [nudge, setNudge] = useState(0);
  const activeId = results.some((r) => r.id === active) ? active : results[0]?.id ?? null;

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
  useEffect(() => { if (open) { const t = window.setTimeout(() => measureFade(), RENDERER.paletteMeasureMs); return () => window.clearTimeout(t); } return undefined; }, [open, results.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { actions.setPaletteOpen(false); setQuery(''); setActive(null); };
  const run = (id: string, mode: 'default' | 'newWindow' | 'bringHere' | 'column' = 'default') => {
    const it = results.find((r) => r.id === id);
    // ticket 529: a dimmed command stays in the list with its reason and does nothing (the palette stays open).
    if (it?.disabled) return;
    close();
    if (mode === 'default') hintShortcut(it?.keys, it?.label ?? '');
    if (mode === 'newWindow' && it?.runNewWindow) it.runNewWindow();
    else if (mode === 'bringHere' && it?.runBringHere) it.runBringHere();
    else if (mode === 'column' && it?.runInColumn) it.runInColumn();
    else it?.run();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const ev = e.nativeEvent;
    if (hitShortcut(ev, 'palette.move')) { e.preventDefault(); setActive(moveActive(results, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (hitShortcut(ev, 'palette.openNewWindow') && activeId) { e.preventDefault(); run(activeId, 'newWindow'); }
    else if (hitShortcut(ev, 'palette.bringHere') && activeId) { e.preventDefault(); run(activeId, 'bringHere'); }
    else if (hitShortcut(ev, 'palette.openInColumn') && activeId) { e.preventDefault(); run(activeId, 'column'); }
    else if (hitShortcut(ev, 'palette.open') && activeId) { e.preventDefault(); run(activeId, 'default'); }
    else if (hitShortcut(ev, 'palette.open')) { e.preventDefault(); setNudge((n) => n + 1); }
    else if (hitShortcut(ev, 'palette.close')) { e.preventDefault(); e.stopPropagation(); close(); }
  };

  return (
    <>
        <Dialog open={open} onOpenChange={(o) => !o && close()} title={scope === 'switch' ? 'Switch project or chat' : scope === 'projects' ? 'Go to a project' : 'Command palette'} hideTitle placement="top" className="max-w-palette ![background-color:var(--idx-popover)] ![backdrop-filter:none]" initialFocusRef={input}>
      <div className="flex min-h-control shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <Search aria-hidden className="size-icon text-muted-foreground" />
        <input ref={input} aria-label={prompt} placeholder={prompt}
          aria-controls={LIST_ID} aria-activedescendant={activeId ? optionDomId(LIST_ID, activeId) : undefined}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
          className="min-h-control-xs min-w-0 flex-1 rounded-sm bg-transparent text-title-card outline-none focus-ring placeholder:text-muted-foreground" />
      </div>
      <div data-testid="palette-list" ref={listBox} data-fade={fade} onScroll={() => measureFade(true)} className="scroll-reveal edge-fade-y min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ maxHeight: `${LAYOUT.paletteListVh}vh` }}>
        {results.length === 0 && query.trim() ? (
          <div key={nudge} data-testid="palette-empty" data-nudge={nudge > 0 || undefined} className="px-4 py-2 motion-safe:data-nudge:animate-fade-in">
            <EmptyState compact icon={SearchX} title={SETTINGS_SEARCH.copy.paletteEmpty(query.trim())} description={`${SETTINGS_SEARCH.copy.paletteEmptyHint} ${SEARCH.copy.notSearched}`} />
          </div>
        ) : (
        <Listbox id={LIST_ID} label="Results" titleFirst activeId={activeId} onActiveChange={setActive} onSelect={run} emptyText="No matches"
          options={results.map((r) => {
            const chat = r.sessionId ? sessions[r.sessionId] : undefined;
            // ticket 935: a chat row carries a status mark only when it says something (working, needs you, error); idle and read rows have none.
            const glyph = chat && r.group === 'Chats' ? glyphFor(chat.status, false, chat.lastError) : null;
            const mark = glyph && (glyph.hollow || (glyph.kind !== 'idle' && glyph.kind !== 'done')) ? glyph : null;
            // Every chat row keeps the mark's place, so titles line up whether or not a row has a mark.
            const SettingIcon = r.settingIcon;
            const slot = SettingIcon ? { icon: <SettingIcon aria-hidden className="size-icon-sm" /> } : r.glyph ? { icon: <StatusGlyph kind={r.glyph.kind} label={r.glyph.label} /> } : r.group === 'Chats' ? { icon: mark ? <StatusGlyph kind={mark.kind} {...(mark.hollow ? { hollow: true } : {})} label={mark.label} /> : <span aria-hidden data-mark-slot className="size-icon shrink-0" /> } : {};
            return { id: r.id, label: r.title ?? r.label, group: headingOf(r), icon: <span data-palette-icon className="grid size-icon shrink-0 place-items-center">{r.id.startsWith('project:') && projects[r.id.slice(8)] ? <PlaceIcon project={projects[r.id.slice(8)]} className="size-icon-sm" /> : (slot as { icon?: ReactNode }).icon ?? null}</span>, ...(r.hint ? { description: r.hint } : {}), ...(r.meta ? { meta: r.meta } : {}), ...(r.keys ? { keys: r.keys } : {}), ...(hitTag(r) ? { tag: hitTag(r) } : {}), ...(r.title ? { second: { text: r.label, ...(r.marks ? { marks: r.marks } : {}) } } : r.marks ? { marks: r.marks } : {}), ...(r.disabled ? { disabled: true } : {}), ...(chat ? { trail: <CliMark session={chat} surface="panel" bare /> } : {}) };
          })} />
        )}
      </div>
      <footer className="flex min-h-control shrink-0 flex-nowrap items-center gap-x-3 border-t border-border px-4 py-1.5 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 items-center gap-x-3 overflow-hidden">
        <span className="flex shrink-0 items-center gap-1"><Kbd keys="up" /><Kbd keys="down" /> Move</span>
        <span className="flex items-center gap-1"><Kbd keys="enter" /> Open</span>
        <span className="flex items-center gap-1"><Kbd keys="esc" /> Close</span>
        {searching ? <span data-testid="palette-searching" className="min-w-0 truncate">{SEARCH.copy.searching}</span> : null}
        {indexNote ? <span data-testid="palette-index-note" className="min-w-0 truncate">{indexNote}</span> : null}
        {/* IDX-1497: while typing, one line says what a search matches (unless the index has something more pressing to say). */}
        {!searching && !indexNote && query.trim() ? <span data-testid="palette-how" title={SEARCH.copy.howItMatches} className="min-w-0 truncate">{SEARCH.copy.howItMatches}</span> : null}
        </div>
        <span data-testid="palette-count" role="status" className="shrink-0 tabular-nums">{SEARCH.copy.resultCount(results.length)}</span>
      </footer>
    </Dialog>
    {handoff.dialog}
    </>
  );
}
