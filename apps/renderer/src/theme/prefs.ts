import { SIDEBAR_COLUMN, type SidebarSection, resolveChatsSectionShown, resolveChatIdleHideHours, resolveProjectQuietDays, AGENT_CHOICE_LABEL, MODEL_MENU, MODEL_SWITCHER, USAGE_STRIP, TERMINAL, OPEN_MODE, type OpenModeId, OPEN_LINKS, type OpenLinkMode, FILE_OPEN, type FileOpenMode, OPEN_PLACE, type OpenKind, type OpenTab, type OpenLinkWay, DETAIL_LEVEL, DETAIL_LEVEL_IDS, type DetailLevelId, CHAT_LIST, CHAT_SECTIONS, CHAT_WIDTH, CHAT_WIDTH_IDS, SIDEBAR_ITEM_IDS, SIDEBAR_LAYOUT, INFO_TAB_IDS, type ChatWidthId, DEFAULT_TRUST_LEVEL, SAFETY_PREFS, DISPLAY, DISPLAY_SIZE_IDS, type DisplaySizeId, EDITOR_IDS, TRUST_LEVEL_IDS, type TrustLevelId, trustLevelMode, type EditorChoice, type GeminiSignIn, PERMISSION_MODE_IDS, PROJECT_ACCENT, RENDERER, RUN_SHELL, NEW_CHAT_CLI, grokContextWindow, type GrokContextWindow, SHORTCUT_LEARNING, resolveAboutChars, resolveAttachErrors, resolveChatListPerProject, resolveEndOfTurnSeconds, resolveEndOfTurnSteps, resolveStuckMinutes, resolveRecapMinutes, TUNING, resolveTuning, type StartCliId, type AgentChoice } from '#config';
import { create } from 'zustand';
import { appIdentity, type BuildFlavor } from '@idx/protocol/config';
import { productName } from '../lib/productName';

/** Ticket 1370: a stored list of picker filter keys, small and clean (the same rule as `cleanKeys` in composer/switcher/pickerScope.ts). */
const cleanKeys = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200))].slice(0, MODEL_SWITCHER.scopeMaxKeys) : []);
import type { EffortId, PermissionMode } from '../host/rpc';
import { pruneMarks, type TurnMark } from '../store/turnMarks';
import { parseExpectations, parseObserverLimits, parseObserverOff, pruneSnoozes, type Expectation } from '../store/observerPrefs';
import type { SafetyPrefsPatch as SafetyPatch } from '@idx/protocol/schemas';
import { LEAD } from '@idx/protocol/config-lead';
import { UI_HOST_PREFS, UI_HOST_PREF_KEYS } from '@idx/protocol/config-control';

/** ticket 231: Auto / Narrow / Medium / Wide / Full (older builds stored normal | wide | full: see `CHAT_WIDTH.legacy`). */
export type ChatWidth = ChatWidthId;
/** ticket 115: where a Claude chat opens: the chat view, or the real `claude` CLI in a terminal in the chat column. */
export type ChatSurface = 'chat' | 'terminal';
/** ticket 293: how new chats open: a fixed surface, or `last` = the one last used in that project. */
export type OpenMode = OpenModeId;
/** ticket 747: `Prefs.usageCredit`; anything that is not a positive amount with a time is dropped. */
function parseUsageCredit(v: unknown): Prefs['usageCredit'] {
  const out: Prefs['usageCredit'] = {};
  if (typeof v !== 'object' || v === null) return out;
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    const r = e as { amount?: unknown; since?: unknown } | null;
    if (r && typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0 && typeof r.since === 'number') out[k] = { amount: r.amount, since: r.since };
  }
  return out;
}
/** ticket 531: see `Prefs.lastWorking`. */
export interface LastWorking { profileId: string; surface: 'chat' | 'terminal'; mode: string | null }
function parseLastWorking(v: unknown): LastWorking | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (typeof r.profileId !== 'string' || r.profileId.length === 0) return null;
  return { profileId: r.profileId, surface: r.surface === 'terminal' ? 'terminal' : 'chat', mode: typeof r.mode === 'string' && r.mode.length > 0 ? r.mode : null };
}

export interface Prefs {
  defaultMode: PermissionMode;
  defaultProfileId: string | null;
  /** Settings ▸ General ▸ Chat width: the default for every project and window. */
  chatWidth: ChatWidth;
  /** ticket 231: a project's own width (the chat header's width button, or the shortcut); absent = the Settings default. */
  chatWidthByProject: Record<string, ChatWidth>;
  /** ticket 231: a window's own width, by window id; beats the project's. Absent = follow the project / Settings. */
  chatWidthByWindow: Record<string, ChatWidth>;
  /** ticket 247: Settings ▸ General ▸ Detail level: how much of the work a chat shows by default (a chat can override it in its menu). */
  detailLevel: DetailLevelId;
  /** The slim session row above the transcript (title, model/mode chips, session menu). */
  sessionHeader: boolean;
  /** ticket 632: the token line under each answer ("1.8k out"). Off by default. */
  showTurnUsage: boolean;
  /** ticket 926: a reply from background work (a task summary) starts open, as normal text. Off by default since ticket 1247 (owner issue 6: it starts folded). */
  openBackgroundReplies: boolean;
  /** ticket 940: an answer (and a background reply) shows all of its text, tables and code; only a very large one folds. On by default. */
  showLongAnswersInFull: boolean;
  /** ticket 710: the model menu lists each CLI's newest models first and older ones under More models (On by default). */
  latestModelsFirst: boolean;
  /** Model menu order. */
  modelListSort: 'recent' | 'most' | 'az';
  /** Ticket 1698: starred model ids per CLI (agent id -> ids, newest first). A star belongs to its CLI. */
  starredModels: Record<string, string[]>;
  /** The old flat starred list: ids not yet placed under a CLI (they move once their catalogue is seen; never dropped). */
  pinnedModels: string[];
  /** Models picked in this app, newest first. Not a use count. */
  recentModelIds: string[];
  /** Ticket 1370: model search shows only these providers (empty = all); see composer/switcher/pickerScope.ts. */
  pickerInclude: string[];
  /** Ticket 1370: providers and accounts left out of the model picker (Settings › Show in model picker, or Hide in the picker). */
  pickerHidden: string[];
  /** ticket 1860: "Opus is now 5.6" lines already read in the model picker. */
  modelNoticesSeen: string[];
  /** Ticket 1370: per account, only these model ids in the picker (blank = all). */
  pickerOnlyModels: Record<string, string[]>;
  /** Last profile used for a new session, per project id. */
  profileByProject: Record<string, string>;
  /** ticket 288: the account the person pinned as the default for new chats in a project (wins over the last one used there). */
  defaultAccountByProject: Record<string, string>;
  /** ticket 379: the colour slot (1..PROJECT_ACCENT.count) a person chose for a project; absent = no colour (ticket 424: the calm shared folder colour). */
  accentByProject: Record<string, number>;
  /** Last permission mode chosen, per project id. */
  modeByProject: Record<string, PermissionMode>;
  /** Projects where the user already confirmed Bypass once (confirm once per project). */
  bypassConfirmed: Record<string, true>;
  /** ticket 472: projects where the user already confirmed using a Cursor model that bills per token (asked once per project). */
  billedModelsConfirmed: Record<string, true>;
  /**
   * Settings ▸ Permissions ▸ Always use Bypass: every new session starts in Bypass, the per-project and
   * last-used mode memory is ignored and the Bypass confirm is skipped. Off by default.
   */
  alwaysBypass: boolean;
  /** The one-time explanation sheet was accepted once; later switches turn it on directly. */
  alwaysBypassIntroduced: boolean;
  /**
   * Globally last-used choices (any project): the fallback for a project with no pick of its own.
   * Updated whenever one is picked or a session starts with it. `null` = never used.
   */
  lastModel: string | null;
  lastMode: PermissionMode | null;
  /** ticket 330: the mode last used by a Gemini chat in any project (Gemini has its own mode list; Claude's is `lastMode`). */
  lastGeminiMode: PermissionMode | null;
  /** ticket 458: the mode last used in a Grok chat (Grok's mode list differs from Claude's and Gemini's). */
  lastGrokMode: PermissionMode | null;
  /** ticket 471: the mode last used in a Cursor chat (Cursor used to share Gemini's `lastGeminiMode`; it now has its own, empty to start). */
  lastCursorMode: PermissionMode | null;
  /** The mode last used in a Kimi chat (its own memory, like Cursor).*/
  lastKimiMode: PermissionMode | null;
  /** The mode last used in an OpenCode chat. */
  lastOpenCodeMode: PermissionMode | null;
  lastDshMode: PermissionMode | null;
  /** The mode last used with an added agent. Kept apart so it never overwrites another agent's mode. */
  lastAcpMode: PermissionMode | null;
  /** ticket 471 (D4): Settings ▸ General ▸ New chats start with: a CLI, or `last` (the one last used; the default). */
  newChatCli: StartCliId;
  /** ticket 471 (D4): a project's own pick (absent = follow Settings). */
  newChatCliByProject: Record<string, AgentChoice>;
  /** ticket 499: Settings ▸ General ▸ the model and effort a new Grok chat starts with (null = Grok's own default). */
  grokStart: GrokStart;
  /** Context window for new Grok chats. */
  grokContextWindow: GrokContextWindow;
  /** ticket 499: a project's own pin (absent = follow Settings, then the project's last pick). */
  grokStartByProject: Record<string, GrokPin>;
  lastProfileId: string | null;
  /** Ticket 1126: the account last used with each CLI (any project). Absent = never chosen. */
  lastProfileByCli: Partial<Record<AgentChoice, string>>;
  /** ticket 476: the account last started as a terminal chat (⌥⌘T), so the Start card opens on that CLI. */
  lastTerminalProfileId: string | null;
  /** ticket 531: the account, surface and mode of the last chat that really started (a terminal that attached, a first send the CLI accepted). New chat falls back to it after a failed start. */
  lastWorking: LastWorking | null;
  /** "Open in editor" (Settings ▸ General). null = the system default app; an editor only once the person picks one (ticket 1247). */
  editor: EditorChoice | null;
  /** Gemini profiles whose user picked the Antigravity login over an API key (Settings ▸ Profiles). */
  geminiSignIn: Record<string, GeminiSignIn>;
  /** ticket 115 / ticket 293: Settings ▸ General ▸ Open new chats as (Chat, Terminal, or Same as last time). */
  chatSurface: OpenMode;
  /** ticket 293: the user picked chatSurface in Settings (an older build's stored Chat is only its default, so it migrates to Same as last time). */
  chatSurfaceChosen: boolean;
  /** ticket 115 / ticket 293: a project's own rule (absent = the Settings default). */
  chatSurfaceByProject: Record<string, OpenMode>;
  /** ticket 293: the surface last used in each project (a Chat | Terminal switch, or a chat opened in either). */
  lastSurfaceByProject: Record<string, ChatSurface>;
  /** ticket 1720: the surface (chat or terminal) a Claude chat was last opened in, on any project; "same as last time" follows it. */
  lastSurface: ChatSurface | null;
  /** ticket 117: a Claude terminal restored after a relaunch resumes its conversation when it is first shown (off = offer Resume). */
  autoResumeClaude: boolean;
  /** ticket 167: Settings ▸ General ▸ Show shortcut hints (a quiet once-a-day tip when a button or menu has a key). On by default since ticket 1383. */
  showShortcutHints: boolean;
  /** ticket 1383: the keys of `FLIPPED_PREFS` the person set in this window (any value). A key not listed still follows the new default. */
  prefsChosen: string[];
  /** The notice above the message box was closed. Kept so an older install still loads. */
  bypassNoticeDismissed: boolean;
  /** The in-menu confirm for Run without asking has been accepted once on this install. */
  runWithoutAskingSeen: boolean;
  /** ticket 1406: Auto and Don't ask are listed in the mode menu (under More modes). Off (default) keeps the menu to four modes. */
  moreModesInMenu: boolean;
  /** ticket 602: Relentless (default) or Normal pacing of the shortcut hints. */
  shortcutHintMode: 'normal' | 'relentless';
  /** ticket 169: a project's own Trust level (project menu ▸ Trust). Beats Always use Bypass and the remembered mode; absent = follow Settings. */
  trustByProject: Record<string, TrustLevelId>;
  /** ticket 169: the mode picker's "Remember for this project" checkbox. */
  rememberModeChoice: boolean;
  /** ticket 170: the first-run macOS permissions explanation was shown (or skipped) once. */
  permissionsIntroSeen: boolean;
  /** ticket 517: the first-run setup card was shown (or skipped) once. */
  firstRunSeen: boolean;
  /** ticket 517: Settings ▸ General ▸ Fine tuning: only the numbers that differ from their default, by `TUNING` row id. */
  tuning: Record<string, number>;
  /** ticket 209: permissions seen granted (read live), so a later revoke shows as drift. */
  permissionsSeenGranted: Record<string, true>;
  /** ticket 209: drift the user dismissed; cleared when that permission is granted again. */
  permissionsDriftHidden: Record<string, true>;
  /** ticket 211: Settings ▸ Appearance ▸ Display size, for every window. */
  displaySize: DisplaySizeId;
  /** ticket 211: a window's own Display size (absent = follow the global one), by window id. */
  displaySizeByWindow: Record<string, DisplaySizeId>;
  /** ticket 217: Settings ▸ General ▸ Chat columns: 2-3 chats of a project side by side on a wide window (on by default; only where each stays wide enough). */
  chatColumns: boolean;
  /** ticket 221: Settings ▸ General ▸ Stop with a single Esc: Esc stops a running turn at once, like the claude CLI (off: it asks first). */
  stopWithSingleEsc: boolean;
  /** ticket 322: Settings ▸ General ▸ Copy on select: a mouse selection in a terminal is copied at once (off by default). */
  terminalCopyOnSelect: boolean;
  /** ticket 320: the terminal's own text size: steps (px) above or below the design size; 0 = as designed. Display size scales the page on top. */
  terminalFontStep: number;
  /** ticket 316: Settings ▸ General ▸ Terminal history: lines a new terminal tab keeps (one of TERMINAL.scrollbackChoices). */
  terminalScrollback: number;
  /** ticket 294: Settings ▸ General ▸ Open links in: the built-in Browser panel, the default browser, or ask each time. */
  linkMode: OpenLinkMode;
  /** ticket 1331: the person picked `linkMode` in Settings. A stored "Default browser" without this is the old default, not a choice, so it follows the new one (Built-in browser). */
  linkModeChosen: boolean;
  /** ticket 365: what a click on a file does: 'idx' = open it in Details (⌘-click: the editor), 'editor' = the other way round. */
  fileOpen: FileOpenMode;
  /** ticket 523: where the person pinned a kind of thing to open (OPEN_PLACE.allowed); a missing kind opens at its home tab. */
  openPins: Partial<Record<OpenKind, OpenTab>>;
  /** ticket 294: the sites the user chose a side for ("Always open <site> in…"), by host. Listed and removable in Settings ▸ General. */
  linkSites: Record<string, OpenLinkWay>;
  /** ticket 502: what the person marked per chat: "Come back to this" (with an optional reminder) and "Mark as handled". Local only. */
  turnMarks: Record<string, TurnMark>;
  /** ticket 514: Settings ▸ General ▸ Watch alerts: the rules turned off (ids), and the thresholds changed from their defaults. */
  observerOff: string[];
  /** ticket 617: the rules that are off by default (Waiting) that the person turned on. */
  observerOn: string[];
  /** ticket 626: Settings ▸ General ▸ Usage strip: where the always-visible usage strip lives (sidebar footer, top bar, off). */
  usageStrip: 'sidebar' | 'topbar' | 'off';
  /** ticket 747: Settings ▸ Usage: what a key-billed account's balance was when the person started counting (dollars) and when. Local only; Clear removes it. */
  usageCredit: Record<string, { amount: number; since: number }>;
  /** ticket 617: chats the person parked ("Done with this"), by id, with the time. Local only; a chat that needs you or starts working is unparked. */
  parked: Record<string, number>;
  /** ticket 617: Settings ▸ General ▸ Sidebar: only the parts that differ from SIDEBAR_ITEMS' default (id -> shown). */
  sidebarItems: Record<string, boolean>;
  /** ticket 1600: the Details tabs' order when the person moved one (every tab id, in order); empty = the default order. */
  infoTabOrder: string[];
  /** ticket 1600: the Details tabs the person hid; empty = all shown. */
  infoTabHidden: string[];
  /** ticket 617: a section's fold (id -> open) once clicked; absent = SIDEBAR_LAYOUT.folds. */
  sidebarFolds: Record<string, boolean>;
  /** ticket 1329: a lead chat's or a try's fold in the sidebar (parent id -> open) once the person clicked it; absent = open while a worker runs or needs you. */
  nestFolds: Record<string, boolean>;
  /** ticket 1264: the sections the person made in the sidebar chat list, in order (sidebar/sections.ts). */
  chatSections: ChatSection[];
  observerLimits: Record<string, number>;
  /** ticket 514: per chat, snoozed until (ms) and what the person expects of it. Local only; never reset with a section. */
  observerSnooze: Record<string, number>;
  observerExpect: Record<string, Expectation>;
  /** ticket 1778: the Files tree's width (px) per project, once the person dragged the divider; absent = FILES_PANEL.tree.default. */
  filesTreeWidth: Record<string, number>;
  /** ticket 1782: the Files list shows files git ignores, dimmed (on by default; the Files panel menu switches it). */
  filesShowIgnored: boolean;
  /** Ticket 1784: a file opened anywhere opens its folders in the Files tree and marks its row (on by default). */
  filesAutoReveal: boolean;
  /** Ticket 1785: a chain of single-folder levels shows as one row (on by default). */
  filesCompactFolders: boolean;
  /** Ticket 1789: related files nest under their parent (a lock file under package.json, x.test.ts under x.ts); on by default. */
  filesNesting: boolean;
  /** Ticket 1789: how each project's Files list is sorted (folders always first); absent = by name. */
  filesSort: Record<string, 'name' | 'type' | 'modified'>;
  /** ticket 541: Settings ▸ General ▸ Run shell commands from chat: Run / Paste on shell blocks in an answer (on by default). */
  runShellEnabled: boolean;
  /** ticket 541: ask before every Run, not only for risky text. */
  runShellConfirmAll: boolean;
  /** ticket 541: ids of the built-in risky kinds (RUN_SHELL.risky) the user turned off. */
  runShellOff: string[];
  /** ticket 541: the user's own words that make Run ask. */
  runShellCustom: string[];
  /** ticket 527: Settings ▸ General ▸ Browser: the search address and the new-tab page. null = the default; start '' = the built-in start page. */
  browserSearch: string | null;
  browserStart: string | null;
  /** ticket 559: console errors "Attach page to chat" adds as text. null = BROWSER_ATTACH.defaultMaxErrors. */
  browserAttachErrors: number | null;
  /** ticket 563: Settings ▸ General ▸ Sidebar chats: chats shown per project (ticket 617: the day fold is gone; parked chats fold instead). null = the CHAT_LIST default. */
  chatListPerProject: number | null;
  /** ticket 1563: Settings ▸ Chat list ▸ Chats shown under Chats (with Projects open beside it). null = the CHAT_LIST default. */
  chatsSectionShown: number | null;
  /** ticket 1571: Settings ▸ Appearance ▸ Chat list: hours of no activity before a chat leaves the sidebar, and days before a project folds into Quiet projects. null = the CHAT_LIST default. */
  chatIdleHideHours: number | null;
  projectQuietDays: number | null;
  /** ticket 1563: the order of the sidebar's two sections once the person moved one; empty = SIDEBAR_COLUMN.sections. Only a difference is stored. */
  sidebarSectionOrder: SidebarSection[];
  /** ticket 653: Settings ▸ General ▸ Sidebar chats ▸ Chat order, the default for every window. null = CHAT_LIST.defaultSort (Latest activity). */
  chatOrder: 'recent' | 'created' | null;
  /** ticket 599: Settings ▸ General ▸ Sidebar chats: the about line on a chat row (null = on, the CHAT_IDENTITY default) and its length (null = CHAT_IDENTITY.aboutChars). */
  chatAboutLine: boolean | null;
  /** ticket 819: Settings ▸ Chats ▸ Chat header labels: the ticket / branch / area / PR chips in the chat header (null = on). */
  chatHeaderLabels: boolean | null;
  chatAboutChars: number | null;
  /** ticket 1190: null or true = vendor colour (the default). false = Monochrome. Colour still drops to ink where it misses 3:1. */
  cliMarkColour: boolean | null;
  /** Settings ▸ Appearance. null = show the short model on chat rows; false = CLI mark only. */
  showRowModel: boolean | null;
  /** ticket 402: Settings ▸ General ▸ End-of-turn summary: seconds and steps before a turn ends with a summary card. null = the END_OF_TURN default. */
  endOfTurnSeconds: number | null;
  endOfTurnSteps: number | null;
  /** ticket 687: Settings ▸ General: minutes of silence before a background job is marked Possibly stuck. null = the STUCK_JOBS default. */
  stuckJobMinutes: number | null;
  /** ticket 705 O1: Settings ▸ General ▸ Chat recap (on by default) and the idle minutes before it shows (null = RECAP.idleMinutes). */
  recapOn: boolean;
  recapMinutes: number | null;
  /** ticket 705 O2: Settings ▸ General: suggest matching recent chats while typing in New chat (on by default). */
  newChatSuggest: boolean;
  /** ticket 705 O4: per chat, the activity time it had when auto-park last parked it, so a chat brought back (Undo, a click) is not parked again until it has new activity. Local only. */
  autoParkStamps: Record<string, number>;
  /** ticket 705 O4: the "would park N chats" preview was confirmed once (the first time the Labs switch left Off). */
  autoParkConfirmed: boolean;
  /** ticket 737 (Simpler layout): when parked chats and come-back reminders were copied into Put away (once; the old flags are kept). null = not yet. */
  putAwayMigrated: number | null;
  /** Set once when chats put away or parked by an older build were moved into Archive. */
  putAwayArchived: number | null;
  /** ticket 737: when this Mac first ran with Simpler layout on; the one-click way back shows for SIMPLER.wayBackDays after it. */
  simplerSeenAt: number | null;
  /** ticket 1877: when this Mac first showed the calmer screen; the one-click way back shows for CALM_SCREEN.wayBackDays after it. */
  calmSeenAt: number | null;
  /** ticket 737: the one line under each chat row (Simpler layout). null = on (the default); false = off. */
  rowLine: boolean | null;
}
/** ticket 499: a Grok model id and effort level to start new chats on. */
export interface GrokStart { model: string | null; effort: EffortId | null }
export type GrokPin = { model?: string; effort?: EffortId };
const isEffortId = (v: unknown): v is EffortId => typeof v === 'string' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(v);
function parseGrokPin(v: unknown): GrokPin | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const pin: GrokPin = { ...(typeof o.model === 'string' && o.model.length > 0 ? { model: o.model } : {}), ...(isEffortId(o.effort) ? { effort: o.effort } : {}) };
  return Object.keys(pin).length > 0 ? pin : null;
}
const parseGrokStart = (v: unknown): GrokStart => { const p = parseGrokPin(v); return { model: p?.model ?? null, effort: p?.effort ?? null }; };
export const DEFAULT_PREFS: Prefs = {
defaultMode: trustLevelMode(DEFAULT_TRUST_LEVEL), defaultProfileId: null, chatWidth: CHAT_WIDTH.default, chatWidthByProject: {}, chatWidthByWindow: {}, detailLevel: DETAIL_LEVEL.default, sessionHeader: true, showTurnUsage: false, openBackgroundReplies: false, showLongAnswersInFull: true, latestModelsFirst: true, modelListSort: 'recent', pinnedModels: [], starredModels: {}, recentModelIds: [], pickerInclude: [], pickerHidden: [], modelNoticesSeen: [], pickerOnlyModels: {}, profileByProject: {}, defaultAccountByProject: {}, accentByProject: {}, modeByProject: {}, bypassConfirmed: {}, billedModelsConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false,
  lastModel: null, lastMode: null, lastGeminiMode: null, lastGrokMode: null, lastCursorMode: null, lastKimiMode: null, lastOpenCodeMode: null, lastDshMode: null, lastAcpMode: null, newChatCli: NEW_CHAT_CLI.default, newChatCliByProject: {}, grokStart: { model: null, effort: null }, grokContextWindow: grokContextWindow(undefined), grokStartByProject: {}, lastProfileId: null, lastProfileByCli: {}, lastTerminalProfileId: null, lastWorking: null, editor: null, geminiSignIn: {},
  chatSurface: OPEN_MODE.default, chatSurfaceChosen: false, chatSurfaceByProject: {}, lastSurfaceByProject: {}, lastSurface: null, autoResumeClaude: true, showShortcutHints: true, prefsChosen: [], bypassNoticeDismissed: false, runWithoutAskingSeen: false, moreModesInMenu: false, shortcutHintMode: SHORTCUT_LEARNING.hints.defaultMode, trustByProject: {}, rememberModeChoice: true, permissionsIntroSeen: false, firstRunSeen: false, tuning: {}, permissionsSeenGranted: {}, permissionsDriftHidden: {},
  displaySize: DISPLAY.default, displaySizeByWindow: {}, chatColumns: true, stopWithSingleEsc: false, terminalScrollback: TERMINAL.scrollbackLines, terminalCopyOnSelect: true, terminalFontStep: 0, linkMode: OPEN_LINKS.default, linkModeChosen: false, fileOpen: FILE_OPEN.default, openPins: {}, linkSites: {}, runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [], browserSearch: null, browserStart: null, browserAttachErrors: null, chatListPerProject: null, chatsSectionShown: null, chatIdleHideHours: null, projectQuietDays: null, sidebarSectionOrder: [], chatOrder: null, chatAboutLine: null, chatHeaderLabels: null, chatAboutChars: null, endOfTurnSeconds: null, endOfTurnSteps: null, stuckJobMinutes: null, recapOn: true, recapMinutes: null, newChatSuggest: true, autoParkStamps: {}, cliMarkColour: null, showRowModel: null, autoParkConfirmed: false, turnMarks: {}, observerOff: [], observerOn: [], parked: {}, sidebarItems: {}, sidebarFolds: {}, infoTabOrder: [], infoTabHidden: [], nestFolds: {}, chatSections: [], observerLimits: {}, observerSnooze: {}, observerExpect: {}, filesTreeWidth: {}, filesShowIgnored: true, filesAutoReveal: true, filesCompactFolders: true, filesNesting: true, filesSort: {}, putAwayMigrated: null, putAwayArchived: null, simplerSeenAt: null, calmSeenAt: null, rowLine: null, usageStrip: USAGE_STRIP.default, usageCredit: {},
};
const isTrust = (v: unknown): v is TrustLevelId => typeof v === 'string' && (TRUST_LEVEL_IDS as readonly string[]).includes(v);
const isDisplaySize = (v: unknown): v is DisplaySizeId => typeof v === 'string' && (DISPLAY_SIZE_IDS as readonly string[]).includes(v);
const isChatWidth = (v: unknown): v is ChatWidth => typeof v === 'string' && (CHAT_WIDTH_IDS as readonly string[]).includes(v);
/** A stored width of this or an older build (`normal` -> Auto, see `CHAT_WIDTH.legacy`), else null. */
export const parseChatWidth = (v: unknown): ChatWidth | null =>
  isChatWidth(v) ? v : typeof v === 'string' && Object.hasOwn(CHAT_WIDTH.legacy, v) ? CHAT_WIDTH.legacy[v]! : null;
const widthMap = (v: unknown): Record<string, ChatWidth> =>
  (isRecord(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const w = parseChatWidth(x); return w ? [[k, w] as const] : []; })) : {});
const isLinkMode = (v: unknown): v is OpenLinkMode => typeof v === 'string' && (OPEN_LINKS.modes as readonly string[]).includes(v);
/** ticket 523: keeps only pins the table allows (a stale or hand-edited value reads as no pin). */
const openPins = (v: unknown): Partial<Record<OpenKind, OpenTab>> => {
  const out: Partial<Record<OpenKind, OpenTab>> = {};
  if (!v || typeof v !== 'object') return out;
  for (const k of OPEN_PLACE.kinds) {
    const t = (v as Record<string, unknown>)[k];
    if ((OPEN_PLACE.allowed[k] as readonly unknown[]).includes(t) && t !== OPEN_PLACE.home[k]) out[k] = t as OpenTab;
  }
  return out;
};
const linkSites = (v: unknown): Record<string, OpenLinkWay> =>
  (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, OpenLinkWay] => e[1] === 'panel' || e[1] === 'browser').slice(0, OPEN_LINKS.maxSites)) : {});
const isSurface = (v: unknown): v is ChatSurface => v === 'chat' || v === 'terminal';
const isOpenMode = (v: unknown): v is OpenMode => v === 'chat' || v === 'terminal' || v === 'last';
/**
 * ticket 1331: where links open. The default moved from the default browser to the built-in browser. The stored blob holds every key, so a
 * stored "Default browser" from an older build cannot be told from that build's default: it follows the new default unless the person
 * picked it in Settings from this build on (`linkModeChosen`). "Ask each time" was never a default, so it could only have been picked: it stays.
 */
export function migrateLinkMode(stored: unknown, chosen: boolean): OpenLinkMode {
  if (!isLinkMode(stored)) return OPEN_LINKS.default;
  if (stored === 'browser' && !chosen) return OPEN_LINKS.default;
  return stored;
}
/** ticket 293: an explicit pick (or a stored Terminal, which could only have been picked) stays; anything else is the new default. */
export function migrateOpenMode(stored: unknown, chosen: boolean): OpenMode {
  if (!isOpenMode(stored)) return OPEN_MODE.default;
  if (stored === 'chat' && !chosen) return OPEN_MODE.default;
  return stored;
}

const MODES: ReadonlySet<string> = new Set(PERMISSION_MODE_IDS);
const isMode = (v: unknown): v is PermissionMode => typeof v === 'string' && MODES.has(v);
const EDITOR_CHOICES: ReadonlySet<string> = new Set([...EDITOR_IDS, 'default']);
const isEditor = (v: unknown): v is EditorChoice => typeof v === 'string' && EDITOR_CHOICES.has(v);
export const isDetailLevel = (v: unknown): v is DetailLevelId => typeof v === 'string' && (DETAIL_LEVEL_IDS as readonly string[]).includes(v);
/** ticket 517: keep only known rows whose value is in range and differs from the default. */
const parseTuning = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (typeof v !== 'object' || v === null) return out;
  for (const row of TUNING.rows) {
    const n = (v as Record<string, unknown>)[row.id];
    if (typeof n === 'number' && resolveTuning(row.id, n) === n && n !== row.default) out[row.id] = n;
  }
  return out;
};
/** ticket 517: the value in force for a Fine tuning row (non-React callers: toasts, timers, store actions). */
export const tuned = (id: string): number => resolveTuning(id, usePrefs.getState().tuning[id]);
const isStartCli = (v: unknown): v is StartCliId => typeof v === 'string' && (NEW_CHAT_CLI.ids as readonly string[]).includes(v);
const isAgentChoice = (v: unknown): v is AgentChoice => typeof v === 'string' && Object.prototype.hasOwnProperty.call(AGENT_CHOICE_LABEL, v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Stored prefs are untrusted (older builds, hand edits): unknown permission modes drop back to the default
 * instead of reaching the host. Existing values ('ask' | 'plan' | 'auto') keep their meaning.
 */
/** Settings that were removed from the app: an old saved value is read without a crash and dropped, so the next save no longer carries it. */
const RETIRED_PREF_KEYS = ['showProjectTabs', 'projectTabsChosen', 'sidebarOrder', 'sidebarSide'] as const;
/** ticket 1563: a stored order counts only when it is a permutation of the two sections and not the default. */
function sectionOrderOf(raw: unknown): SidebarSection[] {
  if (!Array.isArray(raw) || raw.length !== SIDEBAR_COLUMN.sections.length) return [];
  const ok = SIDEBAR_COLUMN.sections.every((x) => raw.includes(x));
  return ok && raw.some((x, i) => x !== SIDEBAR_COLUMN.sections[i]) ? (raw as SidebarSection[]) : [];
}
/**
 * ticket 1383: window prefs whose default was flipped on. This window stores every key, so an older build's stored copy of the OLD
 * default cannot be told from a choice. Rule: a key the person set from this build on is in `prefsChosen` and keeps its value; a key
 * not listed keeps a stored value that differs from the old default (he changed it, so it stays), and only a stored value equal to
 * the old default follows the new one.
 * Ticket 1385: only where a build with the old default ever ran (`oldDefaultOn`). Every stable release (0.1.67 to 0.1.88) shipped shortcut
 * hints on; only Nightly and dev builds of 21 to 23 Nov had them off. So on the stable app a stored Off was always the person's choice and stays.
 */
/** ticket 1593: `terminalCopyOnSelect` and `openBackgroundReplies` were off in every build (stable too), so a stored false from any flavor is the old default. */
export const FLIPPED_PREFS = {
  showShortcutHints: { was: false, oldDefaultOn: ['nightly', 'dev'] },
  terminalCopyOnSelect: { was: false, oldDefaultOn: ['prod', 'nightly', 'dev'] },
  // ticket 1724: the owner does not want a sub-agent's whole report in the thread, so replies are folded by default again; a stored true that was never chosen follows.
  openBackgroundReplies: { was: true, oldDefaultOn: ['prod', 'nightly', 'dev'] },
} as const satisfies Partial<Record<keyof Prefs, { was: unknown; oldDefaultOn: readonly BuildFlavor[] }>>;
/** The flavor of this window's app, from the product name main reports (stable when there is no desktop bridge). */
export function prefsFlavor(): BuildFlavor {
  const name = productName();
  return name === appIdentity('nightly').productName ? 'nightly' : name === appIdentity('dev').productName ? 'dev' : 'prod';
}
export function sanitizePrefs(raw: unknown, flavor: BuildFlavor = prefsFlavor()): Prefs {
  const out: Record<string, unknown> = { ...sanitizeKnown(raw) };
  for (const k of RETIRED_PREF_KEYS) delete out[k];
  const chosen = new Set(out.prefsChosen as string[]);
  for (const [k, f] of Object.entries(FLIPPED_PREFS)) {
    if (!(f.oldDefaultOn as readonly BuildFlavor[]).includes(flavor)) continue;
    if (!chosen.has(k) && out[k] === f.was) out[k] = (DEFAULT_PREFS as unknown as Record<string, unknown>)[k];
  }
  return out as unknown as Prefs;
}
function sanitizeKnown(raw: unknown): Prefs {
  const r = isRecord(raw) ? raw : {};
  const modes = isRecord(r.modeByProject) ? Object.entries(r.modeByProject).filter((e): e is [string, PermissionMode] => isMode(e[1])) : [];
  const bc = isRecord(r.bypassConfirmed) ? r.bypassConfirmed : {};
  const confirmed = Object.keys(bc).filter((k) => bc[k] === true);
  return {
    ...DEFAULT_PREFS,
    ...(r as Partial<Prefs>),
    defaultMode: isMode(r.defaultMode) ? r.defaultMode : DEFAULT_PREFS.defaultMode,
    chatWidth: parseChatWidth(r.chatWidth) ?? CHAT_WIDTH.default,
    chatWidthByProject: widthMap(r.chatWidthByProject),
    chatWidthByWindow: widthMap(r.chatWidthByWindow),
    detailLevel: isDetailLevel(r.detailLevel) ? r.detailLevel : DETAIL_LEVEL.default,
    sessionHeader: r.sessionHeader !== false,
    showTurnUsage: r.showTurnUsage === true,
    openBackgroundReplies: r.openBackgroundReplies === true,
    showLongAnswersInFull: r.showLongAnswersInFull !== false,
    latestModelsFirst: r.latestModelsFirst !== false,
    modelListSort: r.modelListSort === 'most' || r.modelListSort === 'az' ? r.modelListSort : 'recent',
    pinnedModels: Array.isArray(r.pinnedModels) ? r.pinnedModels.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MODEL_MENU.copy.pinnedMax) : [],
    starredModels: isRecord(r.starredModels) ? Object.fromEntries(Object.entries(r.starredModels as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MODEL_MENU.copy.pinnedMax) : []] as const).filter(([, v]) => v.length > 0)) : {},
    recentModelIds: Array.isArray(r.recentModelIds) ? r.recentModelIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MODEL_MENU.copy.recentMax) : [],
    pickerInclude: cleanKeys(r.pickerInclude),
    pickerHidden: cleanKeys(r.pickerHidden),
    modelNoticesSeen: cleanKeys(r.modelNoticesSeen),
    pickerOnlyModels: isRecord(r.pickerOnlyModels) ? Object.fromEntries(Object.entries(r.pickerOnlyModels as Record<string, unknown>).slice(0, MODEL_SWITCHER.scopeMaxKeys).map(([k, v]) => [k, cleanKeys(v)] as const).filter(([, v]) => v.length > 0)) : {},
    profileByProject: isRecord(r.profileByProject) ? (r.profileByProject as Record<string, string>) : {},
    defaultAccountByProject: isRecord(r.defaultAccountByProject) ? (r.defaultAccountByProject as Record<string, string>) : {},
    accentByProject: isRecord(r.accentByProject) ? Object.fromEntries(Object.entries(r.accentByProject).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) >= 1 && (e[1] as number) <= PROJECT_ACCENT.count)) : {},
    modeByProject: Object.fromEntries(modes),
    bypassConfirmed: Object.fromEntries(confirmed.map((k) => [k, true as const])),
    billedModelsConfirmed: isRecord(r.billedModelsConfirmed) ? Object.fromEntries(Object.entries(r.billedModelsConfirmed).filter((e) => e[1] === true).map((e) => [e[0], true as const])) : {},
    alwaysBypass: r.alwaysBypass === true,
    alwaysBypassIntroduced: r.alwaysBypassIntroduced === true,
    lastModel: typeof r.lastModel === 'string' && r.lastModel.length > 0 ? r.lastModel : null,
    lastMode: isMode(r.lastMode) ? r.lastMode : null,
    lastGeminiMode: isMode(r.lastGeminiMode) ? r.lastGeminiMode : null,
    lastGrokMode: isMode(r.lastGrokMode) ? r.lastGrokMode : null,
    lastCursorMode: isMode(r.lastCursorMode) ? r.lastCursorMode : null,
    lastKimiMode: isMode(r.lastKimiMode) ? r.lastKimiMode : null,
    lastOpenCodeMode: isMode(r.lastOpenCodeMode) ? r.lastOpenCodeMode : null,
    lastDshMode: isMode(r.lastDshMode) ? r.lastDshMode : null,
    lastAcpMode: isMode(r.lastAcpMode) ? r.lastAcpMode : null,
    newChatCli: isStartCli(r.newChatCli) ? r.newChatCli : NEW_CHAT_CLI.default,
    newChatCliByProject: isRecord(r.newChatCliByProject) ? Object.fromEntries(Object.entries(r.newChatCliByProject).filter((e): e is [string, AgentChoice] => isStartCli(e[1]) && e[1] !== 'last')) : {},
    grokStart: parseGrokStart(r.grokStart),
    grokContextWindow: grokContextWindow(r.grokContextWindow),
    grokStartByProject: isRecord(r.grokStartByProject) ? Object.fromEntries(Object.entries(r.grokStartByProject).map(([k, v]) => [k, parseGrokPin(v)]).filter((e): e is [string, GrokPin] => e[1] !== null)) : {},
    lastProfileId: typeof r.lastProfileId === 'string' && r.lastProfileId.length > 0 ? r.lastProfileId : null,
    lastProfileByCli: isRecord(r.lastProfileByCli) ? Object.fromEntries(Object.entries(r.lastProfileByCli).filter((e): e is [AgentChoice, string] => isAgentChoice(e[0]) && typeof e[1] === 'string' && e[1].length > 0)) : {},
    lastTerminalProfileId: typeof r.lastTerminalProfileId === 'string' && r.lastTerminalProfileId.length > 0 ? r.lastTerminalProfileId : null,
    lastWorking: parseLastWorking(r.lastWorking),
    editor: isEditor(r.editor) ? r.editor : null,
    geminiSignIn: isRecord(r.geminiSignIn)
      ? Object.fromEntries(Object.entries(r.geminiSignIn).filter((e): e is [string, GeminiSignIn] => e[1] === 'api-key' || e[1] === 'agy' || e[1] === 'agy-business'))
      : {},
    chatSurface: migrateOpenMode(r.chatSurface, r.chatSurfaceChosen === true),
    chatSurfaceChosen: r.chatSurfaceChosen === true || r.chatSurface === 'terminal',
    chatSurfaceByProject: isRecord(r.chatSurfaceByProject) ? Object.fromEntries(Object.entries(r.chatSurfaceByProject).filter((e): e is [string, OpenMode] => isOpenMode(e[1]))) : {},
    lastSurface: isSurface(r.lastSurface) ? r.lastSurface : null,
    lastSurfaceByProject: isRecord(r.lastSurfaceByProject) ? Object.fromEntries(Object.entries(r.lastSurfaceByProject).filter((e): e is [string, ChatSurface] => isSurface(e[1]))) : {},
    autoResumeClaude: r.autoResumeClaude !== false,
    showShortcutHints: typeof r.showShortcutHints === 'boolean' ? r.showShortcutHints : DEFAULT_PREFS.showShortcutHints,
    prefsChosen: Array.isArray(r.prefsChosen) ? [...new Set(r.prefsChosen.filter((k): k is string => typeof k === 'string' && Object.hasOwn(FLIPPED_PREFS, k)))] : [],
    bypassNoticeDismissed: r.bypassNoticeDismissed === true,
    runWithoutAskingSeen: r.runWithoutAskingSeen === true,
    moreModesInMenu: r.moreModesInMenu === true,
    shortcutHintMode: (SHORTCUT_LEARNING.hints.modeIds as readonly unknown[]).includes(r.shortcutHintMode) ? (r.shortcutHintMode as 'normal' | 'relentless') : SHORTCUT_LEARNING.hints.defaultMode,
    trustByProject: isRecord(r.trustByProject) ? Object.fromEntries(Object.entries(r.trustByProject).filter((e): e is [string, TrustLevelId] => isTrust(e[1]))) : {},
    rememberModeChoice: r.rememberModeChoice !== false,
    permissionsIntroSeen: r.permissionsIntroSeen === true,
    firstRunSeen: r.firstRunSeen === true,
    tuning: parseTuning(r.tuning),
    permissionsSeenGranted: trueMap(r.permissionsSeenGranted),
    permissionsDriftHidden: trueMap(r.permissionsDriftHidden),
    displaySize: isDisplaySize(r.displaySize) ? r.displaySize : DISPLAY.default,
    chatColumns: r.chatColumns !== false,
    stopWithSingleEsc: r.stopWithSingleEsc === true,
    terminalCopyOnSelect: r.terminalCopyOnSelect !== false,
    terminalFontStep: Number.isInteger(r.terminalFontStep) ? Math.min(TERMINAL.fontStepMax, Math.max(TERMINAL.fontStepMin, r.terminalFontStep as number)) : 0,
    terminalScrollback: (TERMINAL.scrollbackChoices as readonly unknown[]).includes(r.terminalScrollback) ? (r.terminalScrollback as number) : TERMINAL.scrollbackLines,
    linkMode: migrateLinkMode(r.linkMode, r.linkModeChosen === true),
    linkModeChosen: r.linkModeChosen === true || r.linkMode === 'ask',
    fileOpen: (FILE_OPEN.modes as readonly unknown[]).includes(r.fileOpen) ? (r.fileOpen as FileOpenMode) : FILE_OPEN.default,
    openPins: openPins(r.openPins),
    linkSites: linkSites(r.linkSites),
    turnMarks: turnMarks(r.turnMarks),
    observerOff: parseObserverOff(r.observerOff),
    observerOn: parseObserverOff(r.observerOn),
    usageCredit: parseUsageCredit(r.usageCredit),
    usageStrip: (USAGE_STRIP.places as readonly unknown[]).includes(r.usageStrip) ? (r.usageStrip as Prefs['usageStrip']) : USAGE_STRIP.default,
    parked: parseParked(r.parked),
    sidebarItems: boolMap(r.sidebarItems, SIDEBAR_ITEM_IDS),
    sidebarFolds: boolMap(r.sidebarFolds, Object.keys(SIDEBAR_LAYOUT.folds)),
    infoTabOrder: infoTabIds(r.infoTabOrder),
    infoTabHidden: infoTabIds(r.infoTabHidden),
    nestFolds: parseNestFolds(r.nestFolds),
    chatSections: parseChatSections(r.chatSections),
    observerLimits: parseObserverLimits(r.observerLimits),
    observerSnooze: pruneSnoozes(r.observerSnooze, Date.now()),
    observerExpect: parseExpectations(r.observerExpect),
    filesTreeWidth: isRecord(r.filesTreeWidth) ? Object.fromEntries(Object.entries(r.filesTreeWidth).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0)) : {},
    filesShowIgnored: r.filesShowIgnored !== false,
    filesAutoReveal: r.filesAutoReveal !== false,
    filesCompactFolders: r.filesCompactFolders !== false,
    filesNesting: r.filesNesting !== false,
    filesSort: isRecord(r.filesSort) ? Object.fromEntries(Object.entries(r.filesSort).filter((e): e is [string, 'name' | 'type' | 'modified'] => e[1] === 'name' || e[1] === 'type' || e[1] === 'modified')) : {},
    runShellEnabled: r.runShellEnabled !== false,
    runShellConfirmAll: r.runShellConfirmAll === true,
    runShellOff: stringList(r.runShellOff, RUN_SHELL.risky.map((k) => k.id)),
    runShellCustom: stringList(r.runShellCustom),
    browserSearch: typeof r.browserSearch === 'string' ? r.browserSearch : null,
    browserStart: typeof r.browserStart === 'string' ? r.browserStart : null,
    chatsSectionShown: typeof r.chatsSectionShown === 'number' && resolveChatsSectionShown(r.chatsSectionShown) === r.chatsSectionShown ? r.chatsSectionShown : null,
    sidebarSectionOrder: sectionOrderOf(r.sidebarSectionOrder),
    chatIdleHideHours: typeof r.chatIdleHideHours === 'number' && resolveChatIdleHideHours(r.chatIdleHideHours) === r.chatIdleHideHours ? r.chatIdleHideHours : null,
    projectQuietDays: typeof r.projectQuietDays === 'number' && resolveProjectQuietDays(r.projectQuietDays) === r.projectQuietDays ? r.projectQuietDays : null,
    chatListPerProject: typeof r.chatListPerProject === 'number' && resolveChatListPerProject(r.chatListPerProject) === r.chatListPerProject ? r.chatListPerProject : null,
    chatOrder: r.chatOrder === 'recent' || r.chatOrder === 'created' ? r.chatOrder : null,
    chatAboutLine: typeof r.chatAboutLine === 'boolean' ? r.chatAboutLine : null,
    chatHeaderLabels: typeof r.chatHeaderLabels === 'boolean' ? r.chatHeaderLabels : null,
    cliMarkColour: typeof r.cliMarkColour === 'boolean' ? r.cliMarkColour : null,
    showRowModel: typeof r.showRowModel === 'boolean' ? r.showRowModel : null,
    chatAboutChars: typeof r.chatAboutChars === 'number' && resolveAboutChars(r.chatAboutChars) === r.chatAboutChars ? r.chatAboutChars : null,
    endOfTurnSeconds: typeof r.endOfTurnSeconds === 'number' && resolveEndOfTurnSeconds(r.endOfTurnSeconds) === r.endOfTurnSeconds ? r.endOfTurnSeconds : null,
    endOfTurnSteps: typeof r.endOfTurnSteps === 'number' && resolveEndOfTurnSteps(r.endOfTurnSteps) === r.endOfTurnSteps ? r.endOfTurnSteps : null,
    stuckJobMinutes: typeof r.stuckJobMinutes === 'number' && resolveStuckMinutes(r.stuckJobMinutes) === r.stuckJobMinutes ? r.stuckJobMinutes : null,
    recapOn: r.recapOn !== false,
    recapMinutes: typeof r.recapMinutes === 'number' && resolveRecapMinutes(r.recapMinutes) === r.recapMinutes ? r.recapMinutes : null,
    newChatSuggest: r.newChatSuggest !== false,
    autoParkStamps: parseParked(r.autoParkStamps),
    autoParkConfirmed: r.autoParkConfirmed === true,
    putAwayMigrated: typeof r.putAwayMigrated === 'number' && Number.isFinite(r.putAwayMigrated) ? r.putAwayMigrated : null,
    putAwayArchived: typeof r.putAwayArchived === 'number' && Number.isFinite(r.putAwayArchived) ? r.putAwayArchived : null,
    simplerSeenAt: typeof r.simplerSeenAt === 'number' && Number.isFinite(r.simplerSeenAt) ? r.simplerSeenAt : null,
    calmSeenAt: typeof r.calmSeenAt === 'number' && Number.isFinite(r.calmSeenAt) ? r.calmSeenAt : null,
    rowLine: typeof r.rowLine === 'boolean' ? r.rowLine : null,
    browserAttachErrors: typeof r.browserAttachErrors === 'number' && resolveAttachErrors(r.browserAttachErrors) === r.browserAttachErrors ? r.browserAttachErrors : null,
    displaySizeByWindow: isRecord(r.displaySizeByWindow) ? Object.fromEntries(Object.entries(r.displaySizeByWindow).filter((e): e is [string, DisplaySizeId] => isDisplaySize(e[1]))) : {},
  };
}

/** ticket 617: stored layout is untrusted: known ids with boolean values only. */
/** ticket 1600: a list of Details tab ids from storage: known ids only, each once, in the stored order. */
const infoTabIds = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && (INFO_TAB_IDS as readonly string[]).includes(x)))] : []);

const boolMap = (v: unknown, ids: readonly string[]): Record<string, boolean> =>
  (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, boolean] => typeof e[1] === 'boolean' && ids.includes(e[0]))) : {});
/** ticket 1329: stored folds are untrusted: parent id -> boolean, the newest `LEAD.nest.foldsMax` kept (insertion order is the age). */
export function parseNestFolds(v: unknown): Record<string, boolean> {
  if (!isRecord(v)) return {};
  const rows = Object.entries(v).filter((e): e is [string, boolean] => typeof e[1] === 'boolean');
  return Object.fromEntries(rows.slice(-LEAD.nest.foldsMax));
}
/** ticket 1264: one user-made section of the sidebar chat list. */
export interface ChatSection { id: string; name: string; open: boolean; chatIds: string[] }
/** ticket 1264: saved sections, cleaned: known shape, names cut to size, a chat in one section only, at most `CHAT_SECTIONS.max`. */
export function parseChatSections(v: unknown): ChatSection[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  const out: ChatSection[] = [];
  for (const x of v) {
    if (!isRecord(x) || typeof x.id !== 'string' || !x.id || ids.has(x.id) || typeof x.name !== 'string') continue;
    ids.add(x.id);
    const chatIds: string[] = [];
    for (const c of Array.isArray(x.chatIds) ? x.chatIds : []) if (typeof c === 'string' && !seen.has(c)) { seen.add(c); chatIds.push(c); }
    out.push({ id: x.id, name: x.name.slice(0, CHAT_SECTIONS.nameMax) || CHAT_SECTIONS.copy.newName, open: x.open !== false, chatIds });
    if (out.length >= CHAT_SECTIONS.max) break;
  }
  return out;
}
/** ticket 617: stored parked flags are untrusted: chat id -> a positive time, newest `CHAT_LIST.parkedMax`. */
export function parseParked(v: unknown): Record<string, number> {
  if (!isRecord(v)) return {};
  const rows = Object.entries(v).flatMap(([k, at]) => (typeof at === 'number' && Number.isFinite(at) && at > 0 ? [[k, at] as const] : []));
  return Object.fromEntries(rows.sort((a, b) => b[1] - a[1]).slice(0, CHAT_LIST.parkedMax));
}

const timeOrUndef = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
/** ticket 502: stored marks are untrusted; keep the three known times, drop empty ones. */
const turnMarks = (v: unknown): Record<string, TurnMark> => pruneMarks(isRecord(v)
  ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
    if (!isRecord(x)) return [];
    const flagAt = timeOrUndef(x.flagAt); const remindAt = timeOrUndef(x.remindAt); const handledAt = timeOrUndef(x.handledAt);
    return [[k, { ...(flagAt ? { flagAt } : {}), ...(flagAt && remindAt ? { remindAt } : {}), ...(handledAt ? { handledAt } : {}) } satisfies TurnMark] as const];
  }))
  : {});
/** A list of short strings (optionally only from `allowed`), no duplicates, at most 50. */
const stringList = (v: unknown, allowed?: readonly string[]): string[] =>
  (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= RUN_SHELL.maxWordLength && (!allowed || allowed.includes(x))).map((x) => x.trim()))].slice(0, RUN_SHELL.maxWords) : []);

const trueMap = (v: unknown): Record<string, true> => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x === true).map(([k]) => [k, true as const])) : {});

/**
 * ticket 412: the safety prefs are held by the host database (`safety.get` / `safety.set`), not by localStorage. This window's
 * copy is in memory; until the host answers it is the most careful one (Careful, Bypass off, nothing confirmed).
 */
export const SAFETY_KEYS = ['trustByProject', 'bypassConfirmed', 'alwaysBypass', 'alwaysBypassIntroduced', 'defaultMode'] as const;
export type SafetyKey = (typeof SAFETY_KEYS)[number];
export type SafetyPrefs = Pick<Prefs, SafetyKey>;
export const cautiousSafety = (): SafetyPrefs => ({ trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: trustLevelMode(SAFETY_PREFS.unreachableLevel) });
const pickSafety = (p: Prefs): SafetyPrefs => ({ trustByProject: p.trustByProject, bypassConfirmed: p.bypassConfirmed, alwaysBypass: p.alwaysBypass, alwaysBypassIntroduced: p.alwaysBypassIntroduced, defaultMode: p.defaultMode });
const omitSafety = (p: Prefs): Record<string, unknown> => { const o: Record<string, unknown> = { ...p }; for (const k of SAFETY_KEYS) delete o[k]; return o; };

/** What an older build left in localStorage for these keys (sanitised; only keys that were really stored). */
export function readLegacySafety(): Partial<SafetyPrefs> {
  try {
    const raw = localStorage.getItem(RENDERER.storage.prefs);
    if (raw === null) return {};
    const json: unknown = JSON.parse(raw);
    if (!isRecord(json)) return {};
    const clean = sanitizePrefs(json);
    const out: Partial<SafetyPrefs> = {};
    for (const k of SAFETY_KEYS) if (k in json) (out as Record<string, unknown>)[k] = clean[k];
    return out;
  } catch { return {}; }
}
/** After the host holds the values: drop them from localStorage so the host stays the single source. */
export function clearLegacySafety(): void {
  try {
    const raw = localStorage.getItem(RENDERER.storage.prefs);
    if (raw === null) return;
    const json: unknown = JSON.parse(raw);
    if (!isRecord(json)) return;
    const next: Record<string, unknown> = { ...json };
    for (const k of SAFETY_KEYS) delete next[k];
    localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(next));
  } catch { /* blocked: nothing to clear */ }
  legacyCleared = true;
}
let legacyCleared = false;

/** The host change that turns `before` into `after`, key by key (a removed key is `null` / `false`). Null when nothing safety-related changed. */
export function safetyPatch(before: SafetyPrefs, after: Partial<SafetyPrefs>): SafetyPatch | null {
  const out: SafetyPatch = {};
  if (after.trustByProject && !same(after.trustByProject, before.trustByProject)) {
    const m: Record<string, TrustLevelId | null> = {};
    for (const k of Object.keys(before.trustByProject)) if (!(k in after.trustByProject)) m[k] = null;
    for (const [k, v] of Object.entries(after.trustByProject)) if (before.trustByProject[k] !== v) m[k] = v;
    out.trustByProject = m;
  }
  if (after.bypassConfirmed && !same(after.bypassConfirmed, before.bypassConfirmed)) {
    const m: Record<string, boolean> = {};
    for (const k of Object.keys(before.bypassConfirmed)) if (!(k in after.bypassConfirmed)) m[k] = false;
    for (const k of Object.keys(after.bypassConfirmed)) if (!before.bypassConfirmed[k]) m[k] = true;
    out.bypassConfirmed = m;
  }
  for (const k of ['alwaysBypass', 'alwaysBypassIntroduced'] as const) if (after[k] !== undefined && after[k] !== before[k]) out[k] = after[k];
  if (after.defaultMode !== undefined && after.defaultMode !== before.defaultMode) out.defaultMode = after.defaultMode;
  return Object.keys(out).length === 0 ? null : out;
}

/** The host connection registers here (store/safetyPrefs.ts); without one (tests, no host yet) a change stays in this window's memory. */
let safetySink: ((patch: SafetyPatch) => void) | null = null;
export function setSafetySink(sink: ((patch: SafetyPatch) => void) | null): void { safetySink = sink; }

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * ticket 1747 (phase 1a): the sidebar prefs in `UI_HOST_PREFS` are owned by the host (host settings, one `ui...` key each). This window keeps
 * its copy in local storage for the first paint and as a mirror an older build can still read. A change made here is sent to the host
 * (`store/uiPrefs.ts` registers the sink); a change that came from the host is adopted with `adoptUiHost`, which does not send it back.
 */
let uiSink: ((patch: Record<string, unknown>) => void) | null = null;
let uiMuted = false;
export function setUiHostSink(sink: ((patch: Record<string, unknown>) => void) | null): void { uiSink = sink; }
/** Takes values the host holds into this window (and its local mirror) without sending them back. */
export function adoptUiHost(patch: Partial<Prefs>): void {
  uiMuted = true;
  try { usePrefs.getState().update(patch); } finally { uiMuted = false; }
}

function readStored(): Prefs | null {
  try {
    const raw = localStorage.getItem(RENDERER.storage.prefs);
    return raw === null ? null : sanitizePrefs(JSON.parse(raw));
  } catch {
    return null;
  }
}
function load(): Prefs {
  return { ...(readStored() ?? DEFAULT_PREFS), ...cautiousSafety() };
}


/**
 * ticket 386 (audit S6): windows share one stored blob, so a write must carry only what THIS window changed.
 * `base` is what this window last knew, `patch` the new values, `fresh` what is stored right now (another
 * window may have changed it). Scalars the patch left unchanged keep the fresh value; map fields (trust and
 * Bypass memory, per-project picks) are merged key by key, so a key another window added survives and a key
 * this window removed is removed. Last writer wins only on the very key both windows changed. Pure.
 */
export function mergePrefs(base: Prefs, patch: Partial<Prefs>, fresh: Prefs): Prefs {
  const out: Record<string, unknown> = { ...fresh };
  for (const [k, v] of Object.entries(patch)) {
    const was = (base as unknown as Record<string, unknown>)[k];
    if (same(v, was)) continue;
    if (isRecord(v) && isRecord(was)) {
      const merged = { ...(isRecord(out[k]) ? (out[k] as Record<string, unknown>) : {}) };
      for (const key of Object.keys(was)) if (!(key in v)) delete merged[key];
      for (const [key, val] of Object.entries(v)) if (!same(val, was[key])) merged[key] = val;
      out[k] = merged;
    } else out[k] = v;
  }
  return sanitizePrefs(out);
}

/** The blob this window writes: everything except the safety prefs (the host holds those). Until the import has cleared them, an older build's stored values stay untouched so the import can still read them. */
function blobFor(next: Prefs): Record<string, unknown> {
  const out = omitSafety(next);
  if (!legacyCleared) {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(RENDERER.storage.prefs) ?? 'null');
      if (isRecord(raw)) for (const k of SAFETY_KEYS) if (k in raw) out[k] = raw[k];
    } catch { /* unreadable: nothing to keep */ }
  }
  return out;
}

export const usePrefs = create<Prefs & { update(p: Partial<Prefs>): void }>((set, get) => ({
  ...load(),
  update(asked) {
    // ticket 1331: setting where links open is a choice, whoever sets it; only a reset (which passes the flag itself) takes the choice back.
    const linked = asked.linkMode !== undefined && asked.linkModeChosen === undefined ? { ...asked, linkModeChosen: true } : asked;
    // ticket 1383: setting a flipped pref is a choice, whatever the value; a caller that passes `prefsChosen` itself (a reset) decides.
    const picked = Object.keys(FLIPPED_PREFS).filter((k) => (linked as Record<string, unknown>)[k] !== undefined);
    const p = picked.length > 0 && linked.prefsChosen === undefined ? { ...linked, prefsChosen: [...new Set([...get().prefsChosen, ...picked])] } : linked;
    const cur = get();
    const base = sanitizePrefs(cur);
    const safety: SafetyPrefs = { ...pickSafety(cur), ...pickDefined(p) };
    const patch = safetyPatch(pickSafety(cur), pickDefined(p));
    const next = { ...mergePrefs(base, p, readStored() ?? base), ...safety };
    try { localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(blobFor(next))); } catch { /* quota or blocked: keep it in memory */ }
    set(next);
    if (patch && safetySink) safetySink(patch);
    if (uiSink && !uiMuted) {
      const hostPatch: Record<string, unknown> = {};
      for (const k of UI_HOST_PREF_KEYS) if ((p as Record<string, unknown>)[k] !== undefined && !same(next[k], cur[k])) hostPatch[UI_HOST_PREFS[k].host] = next[k];
      if (Object.keys(hostPatch).length > 0) uiSink(hostPatch);
    }
  },
}));
const pickDefined = (p: Partial<Prefs>): Partial<SafetyPrefs> => { const o: Record<string, unknown> = {}; for (const k of SAFETY_KEYS) if (p[k] !== undefined) o[k] = p[k]; return o as Partial<SafetyPrefs>; };

/** ticket 386: another window wrote the prefs; take its values so this window never writes from a stale copy. The safety prefs are not in that blob (ticket 412): they arrive as `safety.changed`. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== RENDERER.storage.prefs || e.newValue === null) return;
    try { usePrefs.setState({ ...sanitizePrefs(JSON.parse(e.newValue)), ...pickSafety(usePrefs.getState()) }); } catch { /* ignore a malformed write */ }
  });
}

/** ticket 293: where a new chat's surface came from: the project's own rule, the last one used, or the Settings default. */
export type SurfaceSource = 'project' | 'last' | 'fallback' | 'setting';
export interface ResolvedSurface { surface: ChatSurface; source: SurfaceSource; }

/**
 * ticket 115 / ticket 293: how a new Claude chat in this project opens. Precedence: the project's own rule, then the Settings
 * rule; "same as last time" uses the project's last surface, or OPEN_MODE.fallback when it has no history. Pure.
 */
export function resolveSurface(p: Pick<Prefs, 'chatSurface' | 'chatSurfaceByProject' | 'lastSurfaceByProject'> & { lastSurface?: ChatSurface | null }, projectId: string | null): ResolvedSurface {
  const own = projectId ? p.chatSurfaceByProject[projectId] : undefined;
  const mode: OpenMode = own ?? p.chatSurface;
  if (mode === 'chat' || mode === 'terminal') return { surface: mode, source: own !== undefined ? 'project' : 'setting' };
  // ticket 1720: the surface last used on any project first; the project's own history only when nothing was used yet.
  const last = p.lastSurface ?? (projectId ? p.lastSurfaceByProject[projectId] : undefined);
  return last !== undefined ? { surface: last, source: 'last' } : { surface: OPEN_MODE.fallback, source: 'fallback' };
}

export function surfaceForProject(projectId: string | null): ChatSurface {
  return resolveSurface(usePrefs.getState(), projectId).surface;
}

/** ticket 115 / ticket 293: null = follow Settings. */
export function setProjectSurface(projectId: string, mode: OpenMode | null): void {
  const { chatSurfaceByProject, update } = usePrefs.getState();
  const next = { ...chatSurfaceByProject };
  if (mode === null) delete next[projectId]; else next[projectId] = mode;
  update({ chatSurfaceByProject: next });
}

/** ticket 293: remember the surface a project last used. Never switches an open chat; only fresh chats read it. */
export function rememberSurface(projectId: string, surface: ChatSurface): void {
  const { lastSurfaceByProject, lastSurface, update } = usePrefs.getState();
  if (lastSurfaceByProject[projectId] === surface && lastSurface === surface) return;
  update({ lastSurfaceByProject: { ...lastSurfaceByProject, [projectId]: surface }, lastSurface: surface });
}
