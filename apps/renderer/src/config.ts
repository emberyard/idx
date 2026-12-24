/** The renderer's single config entry point (subpath import `#config`); everything comes from @idx/protocol. */
export {
  FOCUS_NAV, BRANCH_BADGE, PRODUCT_NAME, APP_ID, RENDERER, PROJECT_ACCENT, DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, QUICK_CHAT_NAME_PREFIX, QUICK_CHAT_ID_LENGTH, SANDBOX_CLEANUP_MAX_DAYS, SANDBOX_CLEANUP_CHOICES, SANDBOX_CLEANUP_COPY, MODELS, URGENT_ATTENTION_KINDS,
  REWIND, SNAPSHOTS, LINE_WHY, STATUS_HINTS, MODE_ROW_PREFIX, MODE_MENU, MODE_JUDGE, PERMISSION_MODES, MODE_BARS, PERMISSION_CYCLE, PERMISSION_MODE_IDS, DEFAULT_PERMISSION_MODE, permissionModeInfo, permissionModeDescription, PERMISSION_ANSWER, LAYOUT, PERF, HISTORY, LIFECYCLE, AGENT_ACTIVITY, CLAUDE_CLI, SHORTCUTS, SHORTCUT_SCOPE_LABELS, SHORTCUT_GUIDE, SHORTCUT_GUIDE_GROUPS, SHORTCUT_LEARNING, MAC_SYSTEM_SHORTCUTS, shortcutCollisions, shortcutsInGuideGroup, shortcutInfo, keysFor, EDITORS, EDITOR_IDS, SYSTEM_EDITOR_LABEL, editorLabel, OPEN_IN, GEMINI_SIGN_IN, FILES_PANEL, CHAT_LINKS, COMPOSER, ABOUT, UPDATE_PILL, UPDATE_UI, UPDATE_CENTRE, AGENT_UPDATES, UPDATE_NOTES_URL, UNITS, DAY_MS, SEARCH, parseSearchQuery, MCP, SECRETS, TERMINAL_CHATS, PHONE_ACCESS, PHONE_REMOTE, GEMINI_CLI, GEMINI_ERRORS, GROK_CLI, GROK_ERRORS, CHAT_TERMINAL, CLI_READINESS, CLI_IDS, cursorBuildIsOld, cursorVersionFromHint, GEMINI_AUTH_LABELS, AGY_CHAT, agyChatDeclared, CHAT_SYNC, TRANSCRIPT_REPAIR,
  ACCOUNTS, ACCOUNT_DIAGNOSE, ACCOUNT_KINDS, ACCOUNT_KIND_INFO, CONNECTIONS, ACCOUNT_CAPABILITIES, CAPABILITY_IDS, CAPABILITY_LABELS, CAPABILITY_COPY, ACCOUNT_WIZARD, GOOGLE_ROUTES, googleRoute, AGENT_CHOICE_LABEL, ANTIGRAVITY, GEMINI,
  BROWSER, BROWSER_ATTACH, ANNOTATE, annotationPageKey, formatAnnotation, formatPageContext, resolveAttachErrors, BROWSER_DEVICES, BROWSER_LOAD, BROWSER_PREFS, resolveSearchTemplate, resolveStartUrl, isSignInPage, isLocalHostName, recentUrl, searchQueryOf, BROWSER_THROTTLE, LISTS, LIST_CAPS, ARCHIVE_PAGE, PROJECTS_PAGE, GLOSSARY,
  APPROVALS, APPROVAL_RISK, approvalRiskLine, PERMISSIONS, TRUST, TRUST_LEVELS, TRUST_LEVEL_IDS, DEFAULT_TRUST_LEVEL, trustLevelMode, trustLevelOfMode,
  INTERRUPT, HOST_WINDOW, ACP_TURN, REFUSAL, refusalMessage, refusalOf, OPENCODE_FAILURE, openCodeFailureOf, STOP_ERROR, describeStopError, echoesStopError, stopExcerpt, stopIsRetryable, CHAT_PILL, QUEUED_WORD, SENDING, SEND_LATENCY, sendingCopyFor, TURN_USAGE, TURN_ACTUALS, CHANGED_FILES, STOP_CONFIRM, QUIET_WORK, BACKGROUND_REPLY, TASK_END_ROWS, COMPACT_ROW, CHAT_STOP, MENUS, YANTRA_IMPORT, WINDOW_TITLE, CHAT_PROCESSES, parseModelIds, checkModelId, geminiPermissionModes, cursorPermissionModes, cursorUnavailableModes, geminiVersionStatus, grokPermissionModes,
} from '@idx/protocol/config';
export { CONTEXT_MAP, CONTEXT_CHANGES, CONTEXT_REVIEW, CONTEXT_RING } from '@idx/protocol/config';
export { TRANSCRIPT_CHECK } from '@idx/protocol/config';
export { CLI_MARKUP } from '@idx/protocol/config';
export { AGENT_PRESENCE, SWITCHABLE_AGENTS, agentSwitchedOff } from '@idx/protocol/config';
export { CLI_LOADED, SUBAGENT_BOARD, AGENT_RUNS } from '@idx/protocol/config';
export type { AnnotationKind, AnnotationTarget, GitFileState } from '@idx/protocol/config';
export { FILES_GIT, FILES_NESTING } from '@idx/protocol/config';
export type { PermissionModeId, PermissionModeInfo, ModeAgent, BrowserLoadErrorKind } from '@idx/protocol/config';
export { CURSOR_CLI, DSH_CLI, KIMI_CLI, kimiPermissionModes, codexPermissionModes, OPENCODE_CLI, opencodePermissionModes, CLI_CHIP, TERMINAL_START_CLIS, GEMINI_TERMINAL_START, TERMINAL_START, BILLED_MODEL_CONFIRM } from '@idx/protocol/config';
export { TUNING, resolveTuning, FIRST_RUN, CLI_SWITCH, GROK_START, GROK_CONTEXT, grokContextWindow, NEW_CHAT_CLI, USAGE_LEDGER, USAGE_READERS } from '@idx/protocol/config';
export type { ChatPillState } from '@idx/protocol/config';
export { TOP_BAR, HEADER_TITLE, CHAT_ID_CARD, SEND_HOLD, SEND_MENU, SIGN_IN_STOP } from '@idx/protocol/config';
export type { GrokContextWindow } from '@idx/protocol/config';
export { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
export { APP_MEMORY } from '@idx/protocol/config-memory';
export { AGENT_FEATURES, EFFORT_CLIS, agentFeatureMatrix, type AgentFeatureState } from '@idx/protocol/config-capabilities';
export { CAPABILITIES, CAPABILITIES_PAGE, CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY, unsetMeans, labHome, labStaysInLabs } from '@idx/protocol/config-default-on';
export { APPROVAL_CONTROL } from '@idx/protocol/config-approval-control';
export { USAGE_TIMELINE, shortcutFeatureId, menuFeatureId, pageFeatureId, settingsFeatureId, panelFeatureId } from '@idx/protocol/config-usage-timeline';
export { PROJECT_MENU, WINDOW_PLACE, USAGE_STRIP, STATUS_STRIP, SIDEBAR_FOOTER, PHONE_ENTRY, DEVICES, USAGE_BAR, USAGE_PAGE, USAGE_ACTIVITY, MAC_ACTIVITY, ACTIVITY_TEACH, CHART_AXIS, USAGE_SAMPLES, USAGE_ABSENT, CLI_PATH, CACHE_WARM, COST_BAR, CHAT_HEADER_METER, CHAT_TOTALS, PRICE_TABLE, usagePercent, usageLimitLabel, usageAbsentCommand, USAGE_LIMIT_LABELS, modelScopeOf, MODEL_WINDOW_PREFIX } from '@idx/protocol/config';
export { HEADLESS, CLI_BRIDGE, ACCOUNT_REFUSED } from '@idx/protocol/config';
export { MOTION_RULES } from '@idx/protocol/config';
export type { ProjectMenuCommand } from '@idx/protocol/config';
export type { CliId, StartCliId } from '@idx/protocol/config';
export type { TrustLevelId, PermissionDef, PermissionGroup, PermissionStatus } from '@idx/protocol/config';
export { ELICITATION, CHAT_OPTIONS, EFFORT_ONLY_KINDS, CHECKLIST, ATTENTION } from '@idx/protocol/config';
export { BACKGROUND_JOBS, KEEP_AWAKE } from '@idx/protocol/config';
export { finishedLab, LABS, BETA_MARK, labStage, LAB_STATES, ROLLBACK, NEW_LOOK, type NewLookPhase } from '@idx/protocol/config';
export { GUIDE, renderKnowledgeTransfer, type GuideSettingsPage } from '@idx/protocol/config-guide';
export type { LabState, LabFeature } from '@idx/protocol/config';
export type { KeepAwakeMode } from '@idx/protocol/config';
export { BEHIND_MARK, CHANGELOG_GROUPS, CHANGELOG_SECTIONS } from '@idx/protocol/changelog';
export { userNoteFor } from '@idx/protocol/whats-new-notes';
export { CHANGELOG, changelogEntry, changelogUpTo } from '@idx/protocol/changelog-app';
export type { ChangelogEntry } from '@idx/protocol/changelog';
export type { AccountKindInfo, AccountKindId, AgentChoice, EarlyModel, AccountCapabilities, CapabilityCell, CapabilityId, CapabilityState, UsageStyle } from '@idx/protocol/config';
export { DATA_REMOVAL, DOCK_MENU, QUIT_GUARD, UPDATE_READY, UPDATE_RESTART_GUARD, UPDATE_RESTART_SHEET } from '@idx/protocol/config-desktop';
export { ATTENTION_STATE, type AttentionReasonId, type AttentionStateId } from '@idx/protocol/config';
export { PROJECT_ROLLUP } from '@idx/protocol/config';
export { DEV_MARKER, NIGHTLY_MARKER, appIdentity, devBadgeLabel, devMainAge, devMarkedTitle, nightlyMarkedTitle, nightlyStatusLine } from '@idx/protocol/config';
export { NIGHTLY_CHANNEL } from '@idx/protocol/config';
export type { NightlyAction, NightlyInfo, NightlyBuildInfo } from '@idx/protocol/config';
export { EMPTY_CHATS, SIDEBAR_FIND, SIDEBAR_ITEMS, SIDEBAR_ITEM_IDS, SIDEBAR_LAYOUT, type SidebarItemId } from '@idx/protocol/config';
export { CHAT_HISTORY } from '@idx/protocol/config';
export { SIDEBAR_NAV, LIVE_REORDER, PROJECT_CLOSE, PROJECT_MOVE, TAB_WARM, CHAT_WARM, TAB_MODE_MARK, STRIP_SLOTS, TAB_DRAG, NEEDS_YOU, FILE_OPEN, SENT_FILES, AGE_LABELS, COMPACT_TIME, revealInFolderLabel, showInFolderLabel, showHereLabel, otherClickHint } from '@idx/protocol/config';
export { FOLDER_DROP, ACTION_COPY, PANEL_MENU, CHAT_INFO, PANES, GROUPS, PANEL_EMPTY, CHAT_ACTIONS, CHAT_MENU, MENU_DANGER, CHAT_ACTION_SURFACES, menuBarLabel } from '@idx/protocol/config';
export type { ChatActionId, ChatActionSurface, ChatMenuCommand } from '@idx/protocol/config';
export { CLI_MARK, PROVIDER_MARK_COPY, EMPTY_REPLIES, UNACTED_TURN, THINKING_SWITCH, PROVENANCE, SNOOZE, OUTSIDE_CHATS, LESSONS } from '@idx/protocol/config';
export type { SnoozePresetId } from '@idx/protocol/config';
export { CLI_FEATURES, CHAT_SETTINGS, INTEL_POINTERS, RUN_SHELL, WORKING_RULES, WORK_ROW, JUMP_LATEST, SMART_LINKS, MID_RUN, LONG_REPLY } from '@idx/protocol/config';
export type { FileOpenMode } from '@idx/protocol/config';
export { TERMINAL, TERMINAL_COPY_ON_SELECT, TERMINAL_MENU, TERMINAL_RESET, OBSERVABILITY, DISPLAY, DISPLAY_SIZE_IDS, CHAT_WIDTH, CHAT_WIDTH_IDS, READING_FRAME, FOLDS, CODE_FOLD, ANSWER_MARKUP, DETAILS, OPEN_MODE, MODE_MEMORY, WHATS_NEW, DETAIL_LEVEL, DETAIL_LEVEL_IDS } from '@idx/protocol/config';
export type { DisplaySizeId, ChatWidthId, DetailLevelId, OpenModeId } from '@idx/protocol/config';
export type { TimingName } from '@idx/protocol/config';
export type { PhoneAccessDefault, ShortcutGuideGroup, ShortcutId, ShortcutInfo, ShortcutScope, EditorChoice, EditorId, GeminiSignIn, OpenInTarget } from '@idx/protocol/config';

/** ticket 63: renderer-only keys and copy for terminal parity. */
export const TERMINAL_PARITY_UI = {
  /** localStorage flag: the Open in terminal heads-up was skipped. */
  handoffConfirmSkipKey: 'idx.openInTerminal.skipConfirm',
} as const;
export { SESSION_COPY, TERMINAL_COPY } from '@idx/protocol/config';
export { OPEN_LINKS, PASTE_CHIP, LIVE_STATUS, BACKGROUND_WORK, LONG_CHAT, CAPTURE_FIXTURE, SCHEDULED_WORK, WORKFLOW_ROWS } from '@idx/protocol/config';
export type { OpenLinkMode, OpenLinkWay } from '@idx/protocol/config';
export { HOOK_BLOCK } from '@idx/protocol/config';
export { LIMIT_REACHED, LIMIT_CARD, NEXT_STEPS, STOPPED_ASK, START_OVER, TERMINAL_DRAFT, NEW_CHAT_TERMINAL_LINK } from '@idx/protocol/config';
export { SHELL_MODE, VIM_COMPOSER, DRAFT_EDIT, DRAFT_STASH } from '@idx/protocol/config';
export { TASKS_CHIP } from '@idx/protocol/config';
export { RESTART_RESUME } from '@idx/protocol/config';
export { projectSlotKeys } from '@idx/protocol/config';
export { TURN } from '@idx/protocol/config';
export type { TurnId, TurnCause, TurnSignal, ObserverRuleId } from '@idx/protocol/config';
export { OBSERVER, observerRuleOn, resolveObserverLimit } from '@idx/protocol/config';
export { CHAT_IDENTITY, CHAT_LIST, resolveAboutChars, resolveChatListPerProject, resolveChatsSectionShown, resolveChatIdleHideHours, resolveProjectQuietDays } from '@idx/protocol/config';
export { ALL_CHATS, CHAT_SECTIONS, SIDEBAR_COLUMN, type SidebarSection } from '@idx/protocol/config';
export type { AllChatsFilter, AllChatsSort } from '@idx/protocol/config';
export { END_OF_TURN, resolveEndOfTurnSeconds, resolveEndOfTurnSteps, resolveEndOfTurnLimits } from '@idx/protocol/config';
export { STUCK_JOBS, resolveStuckMinutes } from '@idx/protocol/config';
export type { EndOfTurnLimits } from '@idx/protocol/config';
export type { ChatListSort } from '@idx/protocol/config';
export { SAFETY_PREFS } from '@idx/protocol/config';
export { SETTINGS_RESET } from '@idx/protocol/config';
export type { SettingsResetEntry } from '@idx/protocol/config';
export { DIALOG_SEVERITY, DANGER_DIALOGS } from '@idx/protocol/config';
export type { DialogSeverity } from '@idx/protocol/config';
export { FOCUS_KEYS } from '@idx/protocol/config';
export { QUIET_FILES } from '@idx/protocol/config';
export type { QuietFileChoice, QuietFileCli } from '@idx/protocol/config';
export { BROWSER_REPORTS } from '@idx/protocol/config';
export { RECAP, resolveRecapMinutes, SUGGEST, AUTO_PARK, REOPEN_COST } from '@idx/protocol/config';
export { CHAT_LABELS, chatDidLine, splitLabelFilters, labelsMatch, SMART_TITLES, smartDisplayTitle } from '@idx/protocol/config';
export { MODEL_MENU, MODE_RISK, unavailableModes, GEMINI_MODE_COPY, GEMINI_UNAVAILABLE_MODES } from '@idx/protocol/config';
// ticket 737 (Labs ▸ Simpler layout)
export { CLOSE_MANY, TAB_CLOSE, PUT_AWAY, SIMPLER, SIMPLER_LAB_ID, SETTINGS_NAV } from '@idx/protocol/config';
export { CHAT_MEMORY, CHAT_FORK, CONTEXT_INTEL, MODEL_SWITCHER } from '@idx/protocol/config';
// ticket 521 (Labs ▸ Health panel and chat timeline)
export { HEALTH } from '@idx/protocol/config';
export { REAL_SMOKE } from '@idx/protocol/config';
export { AGY_MODES, AGY_MODE_COPY, AGY_UNAVAILABLE_MODES, agyPermissionModes } from '@idx/protocol/config';
export { OPEN_PLACE } from '@idx/protocol/config';
export type { OpenKind, OpenTab } from '@idx/protocol/config';
export { LAST_USED } from '@idx/protocol/config';
// ticket 920: Past chats (every CLI's saved chats on this Mac, read-only).
export { PALETTE_MATCH, PALETTE_VIEW, SETTINGS_SEARCH, type PaletteKind } from '@idx/protocol/config-settings-search';
export { SETTING_HOMES, homeKeys, settingsOf, type Home, type HomePlace, type SettingsEntryId } from '@idx/protocol/config-settings-homes';
export { LIMIT_CONTINUE, LIMIT_CONTINUE_COPY, agentAccountName, detectLimitMessage, modelLimitOf, modelLimitOfNotice, modelScopeKey, LIMIT_SENTENCE } from '@idx/protocol/config-limit-continue';
export { CONTEXT_METER, LIMIT_VIEW, LIMITS_TABLE } from '@idx/protocol/config-limits';
export { RECALL, RECALL_CLI_NAMES, RECALL_CLIS, recallWords, isRecallTool, type RecallCliId } from '@idx/protocol/config-recall';
// ticket 1497: one chat link form (idx://chat/<id>) for answers, tools and the phone.
export { DROP_ON_ROW, QUOTE, SEND_AND_NEW } from '@idx/protocol/config';
export { CHAT_LINK, chatHref, chatIdFromHref, chatLinkMarkdown, chatReferenceText, chatRefsIn, chatTextParts, mayNameAChat, plainChatText, stripChatRef } from '@idx/protocol/config-chat-links';
export { LIBRARY, OUTPUTS, libraryDateSince, parseLibraryQuery, outputContinueText, type LibraryDatePreset } from '@idx/protocol/config-search';
export { DATA_PAGE } from '@idx/protocol/config';
// ticket 1340: Claude sign-ins already on this Mac (a Keychain slot or a folder of their own).
export { CLAUDE_SIGNINS, claudeSignInName, classifyClaudeFolder, type ClaudeSignInKind } from '@idx/protocol/config-claude-signins';
export { EDIT_PROMPT } from '@idx/protocol/config';
export { REPLY_CARD } from '@idx/protocol/config';

/**
 * Clock numbers for the kit date-time field. The field source may not hold two-digit literals
 * (the constants lint). Strings and tests may.
 */
export const DATE_TIME = {
  stepMinutes: 30,
  eveningHour: 18,
  morningHour: 9,
  noonHour: 12,
  dayHours: 24,
  dayEndHour: 23,
  dayEndMinute: 59,
  monthCount: 12,
  hourMs: 3_600_000,
  minuteMs: 60_000,
  eveningLeadMs: 60_000,
  msPerSecond: 1_000,
  maxYear: 9999,
  /** `YYYY-MM-DD` length. A longer stored value carries a time. */
  dateChars: 10,
  yearWidth: 4,
} as const;
export { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
export type { TaskEndVerb } from '@idx/protocol/config';
export { BACKGROUND_CALM } from '@idx/protocol/config';
export { JOB_FAILURE, PLAIN_TOOLS } from '@idx/protocol/config';
export { SIGNALS } from '@idx/protocol/config-signals';
export { MASTER_CHAT, type WorkPriority } from '@idx/protocol/config-master';
export { INFO_TAB_ITEMS, INFO_TAB_IDS, INFO_TABS_LAYOUT } from '@idx/protocol/config';
export type { InfoTabId } from '@idx/protocol/config';
export { STEP_ROWS } from '@idx/protocol/config';
export { NO_ANSWER } from '@idx/protocol/config';
export { PINNED_MARK } from '@idx/protocol/config';
export { FILES, FILE_ERRORS, FILE_ERROR_KINDS } from '@idx/protocol/config';
export type { FileErrorKind } from '@idx/protocol/config';
export { COPY_MESSAGE } from '@idx/protocol/config';
export { RESYNC } from '@idx/protocol/config';
