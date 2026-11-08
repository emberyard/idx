import { AGENT_CHOICE_LABEL, CHAT_WIDTH, DETAIL_LEVEL, DISPLAY, KEEP_AWAKE, LABS, LAST_USED, LONG_REPLY, NEW_CHAT_CLI, OPEN_MODE, PRODUCT_NAME, RECALL, SETTINGS_SEARCH, SIMPLER, SMART_TITLES, type DisplaySizeId } from '#config';
import { EMAIL } from '@idx/protocol/config-email';
import type { HostSettings } from '../host/rpc';
import { matchScore } from '../palette/palette';
import type { SettingsSection } from '../store/store';
import type { Prefs } from '../theme/prefs';
import type { ThemePreference } from '../theme/theme';
import { SECTIONS, SIMPLER_SECTIONS, sectionLabel, simplerGroupOf } from './SettingsNav';

/**
 * ticket 935: every Settings page and every setting, findable by name and by plain other names, from ⌘K and from the search box in
 * Settings. One list, kept honest by settingsIndex.test.tsx: it renders each page with its folds open and fails when a row on the page
 * is missing here, or a row here is gone from its page. Labs rows come from the live Labs list (`labEntries`).
 */
export interface SettingEntry {
  id: string;
  page: SettingsSection;
  /** What the result says. */
  title: string;
  /** The row's own label on the page, when the title says more ("Display size, this window" for the row "This window"). */
  row?: string;
  /** A titled block of the page (Color scheme), found by its heading instead of a row. */
  block?: string;
  /** The whole page. */
  isPage?: true;
  /** The Advanced fold the row sits in (opened when the row is chosen). */
  fold?: string;
  /** Other names a person might type, space separated (never shown). */
  words?: string;
  /** The current value, in the words the control shows. */
  value?: (c: SettingValues) => string | null;
  /** The row shows only in some states (another setting on, a project open): the page test does not require it. */
  sometimes?: true;
  /** A Labs feature row (`data-lab`). */
  lab?: string;
}

/** What a value is read from: this window's preferences, the colour scheme and the host's settings (null until they load). */
export interface SettingValues { prefs: Prefs; theme: ThemePreference; host: HostSettings | null; windowId: string }

const C = SETTINGS_SEARCH.copy;
const onOff = (v: boolean | undefined | null): string | null => (v === undefined || v === null ? null : v ? C.on : C.off);
const host = <K extends keyof HostSettings>(k: K, fallback: HostSettings[K], show: (v: NonNullable<HostSettings[K]>) => string | null) =>
  (c: SettingValues) => (c.host ? show((c.host[k] ?? fallback) as NonNullable<HostSettings[K]>) : null);
const THEME_LABELS: Record<string, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** The pages: a sidebar section, and a tab of a section that holds more than one page. */
function pageEntries(): SettingEntry[] {
  const out: SettingEntry[] = SIMPLER_SECTIONS.map((g) => ({ id: `page:${g.id}`, page: g.id, title: g.label, isPage: true }));
  for (const g of SIMPLER_SECTIONS) {
    for (const id of g.holds) {
      if (out.some((e) => e.page === id)) continue;
      out.push({ id: `page:${id}`, page: id, title: sectionLabel(id), isPage: true });
    }
  }
  for (const s of SECTIONS) {
    if (out.some((e) => e.page === s.id) || s.id === 'archive') continue;
    out.push({ id: `page:${s.id}`, page: s.id, title: s.label, isPage: true });
  }
  const PAGE_WORDS: Partial<Record<SettingsSection, string>> = {
    appearance: 'look theme colours colors dark light display size zoom font',
    shortcuts: 'keys keyboard hotkeys keybindings',
    profiles: 'accounts logins sign in clis claude gemini grok cursor kimi codex',
    connections: 'jira integrations mcp tools',
    usage: 'limits quota plan tokens cost',
    phone: 'mobile iphone remote',
    rules: 'memory instructions claude.md agents.md',
    permissions: 'approvals bypass allow deny ask safety permission',
    data: 'storage backups disk delete uninstall privacy',
    labs: 'experiments beta features',
    diagnostics: 'health logs errors debug versions',
    about: 'version updates licence',
    time: 'time spent ledger week',
    notices: 'licences open source',
  };
  return out.map((e) => { const words = PAGE_WORDS[e.page]; return words ? { ...e, words } : e; });
}

const ADV = 'general';
const ADV_CHATS = 'chats';
const ADV_LOOK = 'appearance-layout';
const product = PRODUCT_NAME;

/** The rows of each page, top to bottom (the order a result list shows them in when they match equally). */
const ROWS: SettingEntry[] = [
  // General
  { id: 'new-chat-cli', page: 'general', title: NEW_CHAT_CLI.label, words: 'default cli agent claude gemini grok cursor antigravity kimi opencode deepseek',
    value: (c) => (c.prefs.newChatCli === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[c.prefs.newChatCli as keyof typeof AGENT_CHOICE_LABEL] ?? null) },
  { id: 'reset-cli-memory', page: 'general', title: LAST_USED.reset, words: 'forget last model mode effort account remembered cli',
    value: () => null },
  { id: 'open-mode', page: 'general', title: OPEN_MODE.copy.section, words: 'chat or terminal surface tui', value: (c) => OPEN_MODE.labels[c.prefs.chatSurface] },
  { id: 'notify-needs', page: 'general', title: 'Notify when a chat needs me', words: 'notifications alerts approval banner', value: host('notifyAttention', true, onOff) },
  { id: 'notify-finished', page: 'general', title: 'Notify when a chat finishes', words: 'notifications alerts done complete', value: host('notifyFinished', false, onOff) },
  { id: 'notify-sound', page: 'general', title: 'Play a sound with notifications', words: 'audio chime beep noise', value: host('notifySound', false, onOff) },
  { id: 'keep-awake', page: 'general', title: 'Keep the Mac awake while chats work', words: 'sleep power caffeinate battery', value: host('keepAwake', KEEP_AWAKE.defaultMode, (v) => KEEP_AWAKE.copy.modeLabels[v]) },
  { id: 'open-files-in', page: 'general', title: 'Open files in', words: 'editor vscode cursor zed xcode' },
  { id: 'open-links-in', page: 'general', title: 'Open links in', words: 'browser safari chrome built-in urls' },
  { id: 'shortcut-hints', page: 'general', title: 'Show shortcut hints', words: 'keyboard tips', value: (c) => onOff(c.prefs.showShortcutHints) },
  { id: 'resume-terminals', page: 'general', fold: ADV, title: 'Claude terminals after a restart', words: 'resume relaunch', value: (c) => (c.prefs.autoResumeClaude ? 'Resume' : 'Ask') },
  { id: 'scrollback', page: 'general', fold: ADV, title: 'Terminal scrollback', words: 'history lines buffer', value: (c) => c.prefs.terminalScrollback.toLocaleString('en-US') },
  { id: 'copy-on-select', page: 'general', fold: ADV, title: 'Copy on select', words: 'terminal clipboard', value: (c) => onOff(c.prefs.terminalCopyOnSelect) },
  { id: 'latest-models', page: 'general', fold: ADV, title: 'Latest models first', words: 'model menu order', value: (c) => onOff(c.prefs.latestModelsFirst) },
  { id: 'hint-style', page: 'general', fold: ADV, title: 'Hint style', words: 'shortcut hints relentless' },
  { id: 'reset-hints', page: 'general', fold: ADV, title: 'Reset shortcut hints', words: 'tips again' },
  { id: 'phone-new-chats', page: 'general', fold: ADV, title: 'Phone access for new chats', words: 'remote control mobile' },
  { id: 'open-files-with', page: 'general', fold: ADV, title: 'Open files with', words: 'editor app' },
  { id: 'files-open-in', page: 'general', fold: ADV, title: 'Files open in', words: 'panel editor' },
  { id: 'search-engine', page: 'general', fold: ADV, title: 'Search engine address', words: 'google duckduckgo browser' },
  { id: 'new-tab', page: 'general', fold: ADV, title: 'New tab opens', words: 'browser start page home' },
  { id: 'console-errors', page: 'general', fold: ADV, title: 'Console errors to attach', words: 'browser devtools' },
  { id: 'notice-time', page: 'general', fold: ADV, title: 'Notice time (ms)', words: 'toast duration' },
  { id: 'error-notice-time', page: 'general', fold: ADV, title: 'Error notice time (ms)', words: 'toast duration' },
  { id: 'notices-at-once', page: 'general', fold: ADV, title: 'Notices at once (notices)', words: 'toasts' },
  { id: 'undo-close', page: 'general', fold: ADV, title: 'Undo time after closing a project (ms)', words: 'undo' },
  { id: 'undo-archive', page: 'general', fold: ADV, title: 'Undo time after archiving (ms)', words: 'undo' },
  { id: 'hover-delay', page: 'general', fold: ADV, title: 'Hover text delay (ms)', words: 'tooltip' },
  { id: 'tool-lines', page: 'general', fold: ADV, title: 'Tool output lines shown (lines)', words: 'output' },
  { id: 'edit-lines', page: 'general', fold: ADV, title: 'Edit lines shown (lines)', words: 'diff' },
  { id: 'prompts-remembered', page: 'general', fold: ADV, title: 'Prompts remembered (prompts)', words: 'history' },
  { id: 'palette-results', page: 'general', fold: ADV, title: '⌘K results (results)', words: 'command palette search' },
  { id: 'agent-progress', page: 'general', fold: ADV, title: 'Sub-agent progress lines', words: 'subagents summaries', value: host('agentProgressSummaries', true, onOff) },
  { id: 'sandbox-cleanup', page: 'general', fold: ADV, title: 'Archive idle sandboxes after', words: 'cleanup tidy', value: host('sandboxCleanupDays', 0, (d) => (d === 0 ? 'Never' : `${d} days`)) },
  { id: 'tidy-empty', page: 'general', fold: ADV, title: 'Tidy up empty chats', words: 'blank cleanup', value: host('tidyEmptyChats', false, onOff) },
  { id: 'auto-continue', page: 'general', fold: ADV, title: 'Auto-continue interrupted work after restart', words: 'resume crash restart', value: host('autoContinueInterrupted', false, onOff) },
  { id: 'auto-continue-projects', page: 'general', fold: ADV, title: 'Auto-continue, per project', row: 'Per project', sometimes: true },
  // Chats
  { id: 'row-line', page: 'chats', title: SIMPLER.copy.rowLineLabel, words: 'sidebar subtitle preview second line' },
  { id: 'smart-titles', page: 'chats', title: SMART_TITLES.copy.settingsLabel, words: 'summary description tags topics gemini local model',
    value: host('smartTitles', SMART_TITLES.defaultEngine, (v) => (v === 'local' ? SMART_TITLES.copy.local : v === 'gemini' ? SMART_TITLES.copy.gemini : SMART_TITLES.copy.off)) },
  { id: 'mode-badge', page: 'chats', title: 'Mode badge on chat rows', words: 'sidebar bypass permission' },
  { id: 'recap', page: 'chats', title: 'Chat recap', words: 'summary catch up idle', value: (c) => onOff(c.prefs.recapOn) },
  { id: 'suggest', page: 'chats', title: 'Suggest matching chats in New chat', words: 'duplicates similar', value: (c) => onOff(c.prefs.newChatSuggest) },
  { id: 'single-esc', page: 'chats', title: 'Stop with a single Esc', words: 'interrupt escape cancel', value: (c) => onOff(c.prefs.stopWithSingleEsc) },
  { id: 'vim', page: 'chats', title: 'Vim keys in the message box', words: 'vi modal editing composer' },
  { id: 'shell-mode', page: 'chats', title: 'Run commands with ! in the message box', words: 'bang shell terminal' },
  { id: 'run-paste', page: 'chats', title: 'Run and Paste on shell blocks', words: 'code blocks run buttons' },
  { id: 'run-confirm', page: 'chats', title: 'Ask before every Run', words: 'confirm shell' },
  { id: 'run-ask-first', page: 'chats', title: 'Ask first when a command', words: 'dangerous commands confirm rm' },
  { id: 'run-own-words', page: 'chats', title: 'Your own words', words: 'custom commands confirm' },
  { id: 'chats-per-project', page: 'chats', fold: ADV_CHATS, title: 'Chats shown per project', words: 'sidebar count limit' },
  { id: 'chat-order', page: 'chats', fold: ADV_CHATS, title: 'Chat order', words: 'sort recent created sidebar' },
  { id: 'header-labels', page: 'chats', fold: ADV_CHATS, title: 'Chat header labels', words: 'ticket branch tags' },
  { id: 'recap-minutes', page: 'chats', fold: ADV_CHATS, title: 'Show it after this many idle minutes', words: 'recap delay', sometimes: true },
  { id: 'end-of-turn-seconds', page: 'chats', fold: ADV_CHATS, title: 'Summarise turns longer than (seconds)', words: 'end of turn summary' },
  { id: 'end-of-turn-steps', page: 'chats', fold: ADV_CHATS, title: 'Or with at least this many steps', words: 'end of turn summary' },
  { id: 'stuck-jobs', page: 'chats', fold: ADV_CHATS, title: 'Flag silent background jobs after (minutes)', words: 'background jobs hung' },
  { id: 'observer-stuck', page: 'chats', fold: ADV_CHATS, title: 'Stuck: Working, but silent', words: 'supervisor watchdog hung' },
  { id: 'observer-failing', page: 'chats', fold: ADV_CHATS, title: 'Failing: Same failures again and again', words: 'supervisor loop' },
  { id: 'sidebar-no-project', page: 'chats', fold: ADV_CHATS, title: 'Sidebar: No project', row: 'No project', words: 'sandbox section loose chats' },
  { id: 'sidebar-open-projects', page: 'chats', fold: ADV_CHATS, title: 'Sidebar: Open projects', row: 'Open projects', words: 'section' },
  { id: 'sidebar-archive', page: 'chats', fold: ADV_CHATS, title: 'Sidebar: Archive', row: 'Archive', words: 'section' },
  { id: 'cli-mark-rows', page: 'chats', fold: ADV_CHATS, title: 'CLI mark on chat rows', words: 'logo icon sidebar' },
  { id: 'reset-sidebar', page: 'chats', fold: ADV_CHATS, title: 'Reset sidebar', words: 'defaults order' },
  // Appearance (top to bottom as drawn)
  // One row since the per-window choice became a note under it (a window sized with ⌘+ / ⌘- says so there); the value says that too.
  { id: 'display-size', page: 'appearance', title: DISPLAY.copy.section, block: DISPLAY.copy.section, row: DISPLAY.copy.rowLabel, words: 'zoom scale text size font size bigger smaller larger ui size density 4k this window',
    value: (c) => { const own = c.prefs.displaySizeByWindow[c.windowId] as DisplaySizeId | undefined; return own && own !== 'auto' ? `${DISPLAY.labels[own]} (${DISPLAY.copy.thisWindow.toLowerCase()})` : DISPLAY.labels[c.prefs.displaySize]; } },
  { id: 'color-scheme', page: 'appearance', title: 'Colour scheme', words: 'theme dark mode light mode colour scheme color scheme appearance night', value: (c) => THEME_LABELS[c.theme] ?? null },
  { id: 'chat-width', page: 'appearance', title: CHAT_WIDTH.copy.section, words: 'reading width narrow wide column', value: (c) => CHAT_WIDTH.labels[c.prefs.chatWidth] },
  { id: 'detail-level', page: 'appearance', title: DETAIL_LEVEL.copy.section, words: 'verbosity steps tool calls summary everything', value: (c) => DETAIL_LEVEL.labels[c.prefs.detailLevel] },
  { id: 'background-replies', page: 'appearance', fold: ADV_LOOK, title: 'Open replies from background work', words: 'background agents', value: (c) => onOff(c.prefs.openBackgroundReplies) },
  { id: 'long-answers', page: 'appearance', fold: ADV_LOOK, title: LONG_REPLY.setting.label, words: 'expand collapse fold rest of reply show all tables answer', value: (c) => onOff(c.prefs.showLongAnswersInFull) },
  { id: 'chat-columns', page: 'appearance', fold: ADV_LOOK, title: 'Chat columns', words: 'split side by side', value: (c) => onOff(c.prefs.chatColumns) },
  { id: 'project-tabs', page: 'appearance', fold: ADV_LOOK, title: 'Show project tabs at the top', words: 'project tabs tab bar top', value: (c) => onOff(c.prefs.showProjectTabs) },
  { id: 'cli-mark-colour', page: 'appearance', title: 'CLI marks: colour', row: 'Company colours', words: 'logos icons monochrome color company colours', value: (c) => (c.prefs.cliMarkColour === false ? 'Monochrome' : 'Colour') },
  { id: 'row-model', page: 'appearance', title: 'Show model on chat rows', words: 'model name cli mark compact sonnet', value: (c) => (c.prefs.showRowModel === false ? 'Off' : 'On') },
  // Accounts & CLIs
  { id: 'cli-claude', page: 'profiles', title: 'Claude Code', words: 'cli path binary install' },
  { id: 'cli-gemini', page: 'profiles', title: 'Gemini CLI', words: 'cli path binary google' },
  { id: 'cli-grok', page: 'profiles', title: 'Grok', words: 'cli path binary xai' },
  { id: 'cli-opencode', page: 'profiles', title: 'OpenCode', words: 'cli path binary free models provider opencode' },
  { id: 'grok-claude-setup', page: 'profiles', title: 'Use my Claude Code setup in Grok chats', words: 'grok mcp' },
  { id: 'cli-dsh-path', page: 'profiles', title: 'DeepSeek Harness', words: 'deepseek dsh binary cli path preview key harness' },
  { id: 'grok-model', page: 'profiles', title: 'Grok model for new chats', words: 'grok' },
  { id: 'grok-effort', page: 'profiles', title: 'Grok effort for new chats', words: 'grok reasoning', sometimes: true },
  { id: 'cli-kimi', page: 'profiles', title: 'Kimi', words: 'kimi moonshot cli path' },
  { id: 'grok-context', page: 'profiles', title: 'Context window', words: 'grok tokens' },
  // Connections
  { id: 'jira', page: 'connections', title: 'Jira', block: 'Jira', words: 'atlassian tickets site token' },
  { id: 'jira-site', page: 'connections', title: 'Jira site', row: 'Site', words: 'atlassian' },
  { id: 'jira-email', page: 'connections', title: 'Jira email', row: 'Email', words: 'atlassian' },
  { id: 'jira-token', page: 'connections', title: 'Jira API token', row: 'API token', words: 'atlassian key' },
  { id: 'recall-tools', page: 'connections', title: 'Chats can look up past chats', words: 'recall history memory', value: host('recallTools', RECALL.defaults.tools, onOff) },
  { id: 'cli-bridge', page: 'connections', title: `Let CLIs talk to ${product}`, words: 'mcp server bridge tools control' },
  // Phone, rules, context
  { id: 'phone-access', page: 'phone', title: 'Phone access', words: 'iphone remote mobile pair' },
  { id: 'working-rules', page: 'rules', title: 'Send working rules to chats', words: 'rules pack instructions' },
  { id: 'working-rules-scope', page: 'rules', title: 'Working rules: applies to', row: 'Applies to', words: 'projects scope' },
  { id: 'context-pointers', page: 'context', title: 'Write context pointers into projects', words: 'claude.md agents.md intel' },
  // Trust
  { id: 'trust-start', page: 'permissions', title: 'New chats start in', words: 'permission mode default bypass ask accept edits plan' },
  { id: 'trust-unanswered', page: 'permissions', title: 'If I don’t answer', words: 'timeout approvals away' },
  { id: 'trust-answer-for-me', page: 'permissions', title: 'Answer for me', words: 'auto approve approvals' },
  { id: 'trust-cautious', page: 'permissions', title: 'Allow cautious requests when I’m away', words: 'auto approve approvals away' },
  { id: 'bypass-email', page: 'permissions', title: 'Email me what Bypass ran', words: 'report digest' },
  { id: 'email-chat-finished', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.switches.chatFinished.label.toLowerCase()}`, row: EMAIL.copy.settings.switches.chatFinished.label, words: 'mail notify done complete', value: host('emailChatFinished', true, onOff) },
  { id: 'email-chat-failed', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.switches.chatFailed.label.toLowerCase()}`, row: EMAIL.copy.settings.switches.chatFailed.label, words: 'mail notify error crash', value: host('emailChatFailed', true, onOff) },
  { id: 'email-usage-limit', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.switches.usageLimit.label.toLowerCase()}`, row: EMAIL.copy.settings.switches.usageLimit.label, words: 'mail notify limit quota', value: host('emailUsageLimit', true, onOff) },
  { id: 'email-release', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.switches.release.label.toLowerCase()}`, row: EMAIL.copy.settings.switches.release.label, words: 'mail notify update version', value: host('emailRelease', true, onOff) },
  { id: 'email-domain', page: 'permissions', fold: 'bypass-email-advanced', title: 'Email: sending domain', row: EMAIL.copy.settings.domainLabel, words: 'mail smtp resend from address' },
  { id: 'email-alerts-from', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.senderLabel.alerts.toLowerCase()}`, row: EMAIL.copy.settings.senderLabel.alerts, words: 'mail sender from address' },
  { id: 'email-activity-from', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.senderLabel.activity.toLowerCase()}`, row: EMAIL.copy.settings.senderLabel.activity, words: 'mail sender from address' },
  { id: 'email-said', page: 'permissions', fold: 'bypass-email-advanced', title: `Email: ${EMAIL.copy.settings.saidLabel.toLowerCase()}`, row: EMAIL.copy.settings.saidLabel, words: 'mail quote reply text', value: host('emailIncludeSaid', true, onOff) },
  { id: 'bypass-key-file', page: 'permissions', fold: 'bypass-email-advanced', title: 'Bypass email: resend key file', row: 'Resend key file', words: 'api key' },
  { id: 'always-allowed', page: 'permissions', title: 'Always allowed', block: 'Always allowed', words: 'allow rules allowlist permissions' },
  { id: 'applescript', page: 'permissions', title: 'Let agents control other Mac apps (AppleScript)', words: 'automation osascript mac permissions' },
  { id: 'mac-permissions', page: 'permissions', title: 'Mac permissions', block: 'Mac permissions', words: 'accessibility screen recording microphone files' },
  // Data
  { id: 'archive', page: 'data', title: 'Archive', words: 'archived chats projects restore' },
  { id: 'data-folder', page: 'data', title: 'Data folder', row: 'Data folder: chats, files of chats with no project, settings, logs, browser data', words: 'storage location' },
  { id: 'preferences', page: 'data', title: 'Preferences', words: 'reset prefs' },
  { id: 'downloaded-updates', page: 'data', title: 'Downloaded updates', words: 'disk space' },
  { id: 'keychain', page: 'data', title: 'Keychain', words: 'secrets passwords keys' },
  { id: 'search-index', page: 'data', title: 'Index chat text for search', words: 'search messages full text' },
  { id: 'search-index-card', page: 'data', title: 'Search index', words: 'rebuild size' },
  { id: 'recall-index', page: 'data', title: 'Search all past chats on this Mac', words: 'recall history other clis', value: host('recallIndex', RECALL.defaults.index, onOff) },
  { id: 'past-chats', page: 'data', title: 'Past chats', words: 'recall history' },
  { id: 'chat-copies', page: 'data', title: 'Chat copies', words: 'export transcripts' },
  { id: 'backups', page: 'data', title: 'Backups', words: 'backup restore safety' },
  { id: 'backup-messages', page: 'data', title: 'Messages', row: 'Messages', words: 'never deleted conversation text' },
  { id: 'backup-shorten', page: 'data', title: 'Shorten tool output after', row: 'Shorten tool output after', words: 'retention days tool result', sometimes: true },
  { id: 'backup-keep', page: 'data', title: 'Backups to keep', row: 'Backups to keep', words: 'how many copies prune', sometimes: true },
  { id: 'backup-maintenance', page: 'data', title: 'Old tool output', row: 'Old tool output', words: 'quiet maintenance shortened', sometimes: true },
  { id: 'backup-folder', page: 'data', title: 'Backups folder', row: 'Backups folder', words: 'where copies live reveal', sometimes: true },
  { id: 'outside-data', page: 'data', title: `Not part of ${product} data`, words: 'other files' },
  { id: 'uninstall', page: 'data', title: `Uninstall ${product}`, words: 'remove delete everything' },
  // Diagnostics, About
  { id: 'time', page: 'diagnostics', title: SIMPLER.copy.timeCardTitle, words: 'time spent ledger week hours' },
  { id: 'supervisor', page: 'diagnostics', title: 'Supervisor', words: 'watchdog stuck loop budget' },
  { id: 'real-cli-check', page: 'diagnostics', title: 'Daily real-CLI check', words: 'smoke test' },
  { id: 'record-usage', page: 'diagnostics', title: 'Record usage', words: 'usage ledger tokens cost' },
  { id: 'time-ledger', page: 'diagnostics', title: 'Time ledger', words: 'time tracking' },
  { id: 'updates', page: 'about', title: 'Updates', words: 'check for updates version upgrade auto update' },
  { id: 'previous-version', page: 'about', title: 'Install previous version', words: 'rollback downgrade' },
  { id: 'guide', page: 'about', title: 'Guide', words: 'help manual docs' },
  { id: 'feedback', page: 'about', title: 'Feedback and bugs', words: 'report issue support' },
];

/** The Labs features (their rows are listed live, so each is found by its own name). */
export function labEntries(features: ReadonlyArray<{ id: string; name: string; state: string; retired?: boolean | undefined }>): SettingEntry[] {
  return features.filter((f) => !f.retired).map((f) => ({
    id: `lab:${f.id}`, page: 'labs' as const, title: f.name, lab: f.id, words: 'labs experiment',
    value: () => LABS.copy.stateLabels[f.state as keyof typeof LABS.copy.stateLabels] ?? null,
  }));
}

/** Every page and row (built on first use: SettingsNav, which it reads, also imports the search box that reads this). */
let all: readonly SettingEntry[] | null = null;
export const settingEntries = (): readonly SettingEntry[] => (all ??= [...pageEntries(), ...ROWS]);

/** The icon of the entry's Settings section (as in the Settings sidebar). */
export const iconOf = (e: SettingEntry): (typeof SIMPLER_SECTIONS)[number]['icon'] => simplerGroupOf(e.page).icon;

/** The breadcrumb of an entry: the sidebar section, then the tab when the page is one of several, then the fold. */
export function whereOf(e: SettingEntry): string {
  const g = simplerGroupOf(e.page);
  const tab = g.id !== e.page ? SECTIONS.find((s) => s.id === e.page)?.label : undefined;
  const page = tab && tab !== g.label ? `${g.label} › ${tab}` : g.label;
  // A page names its section only when it is a tab of one (Usage under Accounts & CLIs); a section page needs no trail.
  if (e.isPage) return tab && tab !== g.label ? g.label : '';
  return C.where(page, e.fold ? SIMPLER.copy.advanced : null);
}

/**
 * The entries that match `query`, best first, each with its score on ⌘K's scale. The title counts most; the other names and the page
 * name count as a hint (so "zoom" finds Display size and "theme" finds Color scheme).
 */
export function searchSettings(entries: readonly SettingEntry[], query: string, limit: number): { entry: SettingEntry; score: number }[] {
  if (!query.trim()) return [];
  return entries
    .map((entry) => {
      const s = matchScore(query, entry.title, `${entry.words ?? ''} ${whereOf(entry)} ${entry.row ?? ''}`);
      // A page ranks just above its own rows when both match equally; the list order (a stable sort) breaks the remaining ties.
      return s === null ? null : { entry, score: s + (entry.isPage ? 1 : 0) };
    })
    .filter((x): x is { entry: SettingEntry; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
