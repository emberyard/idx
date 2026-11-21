import { LIMIT_CONTINUE } from './config-limit-continue.js';

/**
 * IDX-1165 (wave 4, lane L0): every stored setting has exactly ONE home. The Settings search index, the reachability test (keyHomes.test.tsx),
 * the row primitives (`useHomeValue`) and the section reset all read this one record, so a key cannot sit in two places or in none.
 *
 *   setting : a control in a Settings entry (section, optional Advanced fold). Its row renders `data-setting-key="<key>"`.
 *   place   : the control lives where the thing is used (Activity, Projects, a project's menu, the footer meter menu, a chat menu), never in Settings.
 *   state   : a stored value no one edits directly (a remembered choice, a per-project map, bookkeeping). It renders no control.
 *   retired : the control is gone; the stored value is kept and read exactly as before, or ignored as before. Nothing migrates it.
 *
 * Keys are the stored names, never renamed. A nested value that has its own row is a dotted key (`tuning.toastMs`); its parent object is `state`.
 * Action ids start with `action:` (a button that changes or deletes stored data). Browser-safe: no node built-ins.
 */

/** The 10 entries, then the 3 of the Advanced group. Internal ids are the surviving ones (`shortcuts` is labelled Keyboard). */
export type SettingsEntryId =
  | 'general' | 'notifications' | 'appearance' | 'shortcuts' | 'profiles' | 'connections' | 'phone' | 'rules' | 'permissions' | 'data'
  | 'labs' | 'diagnostics' | 'about' | 'capabilities';

export type HomePlace = 'activity' | 'projects' | 'project-menu' | 'footer-menu' | 'chat-menu';

export type Home =
  | { kind: 'setting'; entry: SettingsEntryId; section: string; advanced?: boolean; label: string; help: string; more?: string; words?: string }
  | { kind: 'place'; place: HomePlace; where: string }
  | { kind: 'state'; why: string }
  | { kind: 'retired'; why: string };

type E = SettingsEntryId;
const set = (entry: E, section: string, label: string, help: string, o: { advanced?: boolean; more?: string; words?: string } = {}): Home =>
  ({ kind: 'setting', entry, section, label, help, ...(o.advanced ? { advanced: true } : {}), ...(o.more ? { more: o.more } : {}), ...(o.words ? { words: o.words } : {}) });
const adv = (entry: E, section: string, label: string, help: string, o: { more?: string; words?: string } = {}): Home => set(entry, section, label, help, { ...o, advanced: true });
const place = (p: HomePlace, where: string): Home => ({ kind: 'place', place: p, where });
const state = (why: string): Home => ({ kind: 'state', why });
const retired = (why: string): Home => ({ kind: 'retired', why });

const REMEMBERED = 'A choice the app remembers for the next new chat. "Forget remembered choices" on the agent card clears it.';
const NEW_CHATS_START = 'Written by the "New chats start in" row on Trust, together with rememberModeChoice.';
const VALUE_KEPT = 'The stored value is kept and read as before; nothing writes it any more.';

/** Host keys (`settings.get` / `settings.set`), prefs keys (`DEFAULT_PREFS`), nested rows, pseudo keys and actions. One record each. */
export const SETTING_HOMES: Readonly<Record<string, Home>> = {
  // ── Host settings ────────────────────────────────────────────────────────────────────────────────────────────────────────
  sandboxCleanupDays: set('data', 'Archive rules', 'Archive idle sandboxes after', 'Sandboxes idle this long are archived, never deleted.'),
  claudePath: set('profiles', 'Claude', 'Claude Code path', 'Where the claude command is. Automatic finds it.'),
  geminiPath: set('profiles', 'Gemini', 'Gemini CLI path', 'Where the gemini command is. Automatic finds it.'),
  grokPath: set('profiles', 'Grok', 'Grok path', 'Where the grok command is. Automatic finds it.'),
  cursorPath: set('profiles', 'Cursor', 'Cursor path', 'Where cursor-agent is. Automatic finds it.'),
  codexPath: set('profiles', 'Codex', 'Codex path', 'Where the codex command is. Automatic finds it.'),
  codexEnabled: retired('No control: Codex is switched on in Settings > Labs > Codex as an agent (IDX-1167). This stored value is never read.'),
  kimiPath: set('profiles', 'More agents', 'Kimi path', 'Where the kimi command is. Automatic finds it.'),
  opencodePath: set('profiles', 'More agents', 'OpenCode path', 'Where the opencode command is. Automatic finds it.'),
  dshPath: adv('profiles', 'More agents', 'DeepSeek Harness path', 'Where the dsh command is. Automatic finds it.'),
  mcpReadTools: set('connections', 'Let agents talk to IDX', 'Read tools', 'Let an agent read settings and project facts.'),
  mcpReadChats: set('connections', 'Let agents talk to IDX', 'Read chat titles', 'Let an agent list your chats and their titles.'),
  mcpWriteSettings: set('connections', 'Let agents talk to IDX', 'Change settings', 'Let an agent change settings. Changes can be undone.'),
  mcpControlChats: set('connections', 'Let agents talk to IDX', 'Run chats', 'Let an agent start and steer chats.'),
  mcpDangerous: set('connections', 'Let agents talk to IDX', 'Act for me', 'Let an agent do things that cannot be undone.'),
  mcpProposeMemory: set('connections', 'Let agents talk to IDX', 'Suggest memories', 'An agent may suggest something to remember; nothing is kept until you keep it.'),
  mcpOrchestrate: retired('Replaced by the per-chat switch Let this chat start workers. The stored value is kept and no longer gates workers.'),
  workersAtOnce: set('connections', 'Workers', 'Workers at once', 'How many workers one chat runs at once. Extra workers wait.'),
  projectMemory: set('connections', 'Let agents talk to IDX', 'Project memory', 'A chat may search its own project’s chats and text files.'),
  recallTools: set('connections', 'Past chats tools', 'Chats can look up past chats', 'Gives a chat two read-only tools for past chats.'),
  recallIndex: set('data', 'Search', 'Search all past chats on this Mac', 'Reads other agents’ saved chats so they can be found.'),
  smartTitles: set('general', 'Chats', 'Chat titles and summaries', 'Who writes a chat’s short title and summary.'),
  grokUseClaudeSetup: set('profiles', 'Grok', 'Use my Claude Code setup in Grok chats', 'Grok also loads your Claude servers, skills and hooks.'),
  kimiEnabled: set('profiles', 'More agents', 'Offer Kimi in the agent picker', 'Kimi is listed. Turn this off to hide it.'),
  opencodeEnabled: set('profiles', 'More agents', 'Offer OpenCode in the agent picker', 'OpenCode is listed. Turn this off to hide it.'),
  dshEnabled: retired('No control: DeepSeek Harness leaves in wave 6. The stored value is honoured.'),
  readAgyUsage: set('profiles', 'Antigravity', 'Read plan usage', 'Shows plan limits on Activity. Usage unknown until a check succeeds.'),
  readGrokUsage: set('profiles', 'Grok', 'Read plan usage', 'Reads Grok plan usage from your saved sign-in.'),
  readCursorUsage: set('profiles', 'Cursor', 'Read plan usage', 'Reads Cursor plan usage from your saved sign-in.'),
  readKimiUsage: set('profiles', 'Kimi', 'Read plan usage', 'Reads Kimi plan usage, or the API key balance, from what kimi saved.'),
  phoneAccessDefault: set('phone', 'New chats', 'Phone access for new chats', 'Off by default. Turn it on for one chat from its header.'),
  chatIdleStopMinutes: set('general', 'This Mac', 'Stop idle chats after', 'Frees memory. Automatic follows how much is free.'),
  approvalTimeoutSec: set('permissions', 'When I’m away', 'Allow safe requests after', 'Never by default. Serious requests always wait for you.'),
  approvalAwayMinutes: set('permissions', 'When I’m away', 'Answer questions and plans for me', 'Wait by default, or answer a question or plan after 1, 5 or 15 min.'),
  approvalCautionWhenAway: set('permissions', 'When I’m away', 'Allow cautious requests when I’m away', 'Only while no IDX window is in front.'),
  autonomousStart: state(NEW_CHATS_START),
  autonomousOffer: state('Set once by the "Start new chats in Autonomous?" card; never edited directly.'),
  quietFilesAskFirst: set('permissions', 'Files IDX changed', 'Ask before skipping an agent’s trust question', 'Off by default.'),
  approvalBypassAskSecrets: retired('Retired by IDX-916: the secret kind’s Run without asking row decides. Kept so an old value still parses; never read.'),
  approvalBypassHeld: set('permissions', 'When a chat runs without asking', 'When a chat runs without asking', 'Each kind either runs and is reported, or waits for you.'),
  approvalBypassAllowed: set('permissions', 'When a chat runs without asking', 'You said stop asking', 'Ask again for one project and kind.'),
  approvalBypassOffered: state('Bookkeeping: which "stop asking?" offers were already shown.'),
  approvalAlwaysAsk: set('diagnostics', 'Approvals log', 'Always ask for this kind', 'Kinds you want to be asked about every time.'),
  bypassNoticeEmail: set('notifications', 'Email', 'Send emails to', 'Run without asking reports and the events below go here.'),
  bypassNoticeEmailFrom: state('Legacy sender; the emailSenders rows replaced it and the host still reads it as a fallback.'),
  bypassNoticeKeyFile: adv('notifications', 'Email sending', 'Resend key file', 'A file holding RESEND_API_KEY.'),
  emailDomain: adv('notifications', 'Email sending', 'Sending domain', 'The domain emails are sent from.'),
  emailSenders: state('Holds the two sender rows (emailSenders.alerts, emailSenders.activity); `releases` has no control.'),
  'emailSenders.alerts': adv('notifications', 'Email sending', 'Sender for alerts', 'Name and address alerts are sent as.'),
  'emailSenders.activity': adv('notifications', 'Email sending', 'Sender for activity', 'Name and address activity emails are sent as.'),
  emailIncludeSaid: adv('notifications', 'Email sending', 'Quote what the agent said', 'Emails quote the agent’s last words under Why.'),
  emailChatFinished: set('notifications', 'Email', 'Email when a chat finishes', 'Needs an address and a key.'),
  emailChatFailed: set('notifications', 'Email', 'Email when a chat fails', 'Needs an address and a key.'),
  emailUsageLimit: set('notifications', 'Email', 'Email at a usage limit', 'Needs an address and a key.'),
  emailRelease: set('notifications', 'Email', 'Email for a new release', 'Needs an address and a key.'),
  tidyEmptyChats: set('data', 'Archive rules', 'Archive empty chats', 'Chats that never got a message are archived when idle.'),
  dailyRealCliCheck: set('diagnostics', 'Real agent check', 'Daily real-agent check', 'Once a day, one tiny prompt to each installed agent.'),
  usageTracking: set('data', 'Recorded activity', 'Record usage and time', 'Off records nothing new. History you already have stays.'),
  spendAlerts: state('Holds the four Spend alerts rows (spendAlerts.*).'),
  'spendAlerts.dayUsd': set('notifications', 'Spend alerts', 'Daily limit', 'Dollars a day on metered accounts. 0 is off.'),
  'spendAlerts.monthUsd': set('notifications', 'Spend alerts', 'Monthly limit', 'Dollars a month on metered accounts. 0 is off.'),
  'spendAlerts.chatUsd': set('notifications', 'Spend alerts', 'Per-chat limit', 'Dollars one chat may spend. 0 is off.'),
  'spendAlerts.atMonthLimit': set('notifications', 'Spend alerts', 'At the monthly limit', 'Warn only, or stop chats on that account.'),
  trackerBaseUrl: place('activity', 'Activity › Time › Worklog suggestions, "Ticket address" in the section menu'),
  supervisorOff: set('diagnostics', 'Supervisor', 'Supervisor rules', 'Four rules watch for stuck, failing, looping and costly chats.'),
  supervisorLimits: set('diagnostics', 'Supervisor', 'Supervisor thresholds', 'When each rule speaks up.'),
  notifyAttention: set('notifications', 'On this Mac', 'Notify when a chat needs me', 'A banner and a Dock bounce while you are elsewhere.'),
  notifyFinished: set('notifications', 'On this Mac', 'Notify when a chat finishes', 'A notification when a reply finishes in a chat you are not looking at.'),
  notifySound: set('notifications', 'On this Mac', 'Play a sound with notifications', 'Do Not Disturb silences it.'),
  notifyKindApproval: set('notifications', 'On this Mac', 'Approvals', 'A banner when a chat waits for an OK.'),
  notifyKindQuestion: set('notifications', 'On this Mac', 'Questions', 'A banner when a chat waits for an answer.'),
  notifyKindFailure: set('notifications', 'On this Mac', 'Failures', 'A banner when a chat stops with an error.'),
  notifyKindLimit: set('notifications', 'On this Mac', 'Limit hit', 'A banner when an account hits a limit.'),
  notifyKindWorker: set('notifications', 'On this Mac', 'Workers waiting', 'A banner when a worker is waiting.'),
  notifyQuietStart: set('notifications', 'On this Mac', 'Quiet hours start', 'Banners stay quiet from this hour.'),
  notifyQuietEnd: set('notifications', 'On this Mac', 'Quiet hours end', 'Banners start again at this hour.'),
  keepAwake: set('general', 'This Mac', 'Keep the Mac awake while chats work', 'A closed lid or a manual sleep still sleeps the Mac.'),
  agentsControlMacApps: set('permissions', 'Agents on this Mac', 'Let agents control other Mac apps (AppleScript)', 'Off by default.'),
  agentProgressSummaries: adv('general', 'Sub-agent progress lines', 'Sub-agent progress lines', 'A short model-written line on a running sub-agent.'),
  shellMode: set('permissions', 'Shell commands', 'Run commands with ! in the message box', 'On by default. The host refuses a command while it is off.'),
  composerVim: set('shortcuts', 'Message box', 'Vim keys in the message box', 'Off until turned on, because it changes what typing does.'),
  shellModeExplained: state('Set once when the first-use explanation of ! shell mode is accepted.'),
  autoContinueInterrupted: set('general', 'After a restart', 'Auto-continue interrupted work after restart', 'Only chats that were working carry on.'),
  limitAutoContinue: retired('The Usage limits row is now When a limit hits. This stored switch is kept and no longer starts a wait by itself.'),
  limitContinueMode: adv('general', 'Usage limits', LIMIT_CONTINUE.label, LIMIT_CONTINUE.help, { more: LIMIT_CONTINUE.terms }),
  limitOnHitByProject: place('project-menu', 'Project ⋯ "When a limit hits"'),
  limitFallbackByProject: place('project-menu', 'Project ⋯ "Fallback order"'),
  autoContinueByProject: place('project-menu', 'Project ⋯ "After a restart: Follow / Continue / Don’t"'),
  workingRulesEnabled: set('rules', 'Working rules', 'Send working rules to chats', 'One pack of short rules sent with every chat.'),
  workingRules: set('rules', 'Working rules', 'Each working rule', 'Turn a rule on or off, or edit its text.'),
  workingRulesByProject: state('The per-project layer of workingRules, written by the "Applies to" picker on Rules & memory.'),
  layeredDefaults: adv('rules', 'Templates and instructions', 'Templates and instructions', 'Your own wording for the built-in templates.'),
  layeredDefaultsByProject: state('The per-project layer of layeredDefaults, written from the same rows.'),
  intelFilesEnabled: set('rules', 'Context pointers', 'Write context pointers into projects', 'Off by default. You preview each file first.'),
  intelFiles: state('Record of what the app added per project; removal reads this and nothing else.'),

  // ── Preferences (DEFAULT_PREFS) ──────────────────────────────────────────────────────────────────────────────────────────
  defaultMode: state(NEW_CHATS_START),
  defaultProfileId: state('The default account, chosen on the account row; not a Settings control.'),
  chatWidth: set('appearance', 'Chat', 'Chat width', 'How wide a chat is.'),
  chatWidthByProject: place('project-menu', 'Project ⋯ chat width'),
  chatWidthByWindow: state('A window’s own chat width, set from that window.'),
  detailLevel: set('appearance', 'Chat', 'Detail level', 'How much of the work shows.'),
  sessionHeader: retired(`Since Simpler the header always shows. ${VALUE_KEPT}`),
  showTurnUsage: retired(`Reply cost and time are on hover (wave 1). ${VALUE_KEPT}`),
  openBackgroundReplies: adv('appearance', 'Replies', 'Open replies from background work', 'A finished background reply stays open.'),
  showLongAnswersInFull: adv('appearance', 'Replies', 'Show long answers in full', 'Only a very large answer folds.'),
  latestModelsFirst: adv('general', 'Terminals', 'Latest models first', 'Newest models lead the model menu.'),
  modelListSort: state('The model menu’s own sort, chosen in that menu.'),
  pinnedModels: state('Models pinned from the model menu.'),
  recentModelIds: state('Recently used models, kept by the model menu.'),
  profileByProject: state('Which account a project uses, set from the project and the account menu.'),
  defaultAccountByProject: state('The default account of a project, set from the account menu.'),
  accentByProject: place('project-menu', 'Project ⋯ Colour'),
  modeByProject: state('A project’s permission mode, set from the project’s Trust menu.'),
  bypassConfirmed: state('Projects where the Run without asking warning was confirmed.'),
  billedModelsConfirmed: state('Billed models the person already accepted once.'),
  alwaysBypass: state(NEW_CHATS_START),
  alwaysBypassIntroduced: state('Set once when the Always run without asking card was shown.'),
  lastModel: state(REMEMBERED), lastMode: state(REMEMBERED), lastGeminiMode: state(REMEMBERED), lastGrokMode: state(REMEMBERED),
  lastCursorMode: state(REMEMBERED), lastKimiMode: state(REMEMBERED), lastOpenCodeMode: state(REMEMBERED), lastDshMode: state(REMEMBERED), lastAcpMode: state(REMEMBERED),
  newChatCli: set('general', 'New chats', 'New chats open in', 'The agent a new chat starts on. Last used follows you.'),
  newChatCliByProject: place('project-menu', 'Project ⋯ agent for new chats'),
  grokStart: state('Holds the Grok model and effort rows (grokStart.model, grokStart.effort).'),
  'grokStart.model': set('profiles', 'Grok', 'Grok model for new chats', 'Grok’s own default when empty.', { more: 'Applies to chats started after the change.' }),
  'grokStart.effort': set('profiles', 'Grok', 'Grok effort for new chats', 'Grok’s own default when empty.'),
  grokContextWindow: set('profiles', 'Grok', 'Context window', 'Tokens a Grok chat may hold.'),
  grokStartByProject: state('A project’s own Grok start, set from the project menu.'),
  lastProfileId: state(REMEMBERED), lastProfileByCli: state(REMEMBERED), lastTerminalProfileId: state(REMEMBERED), lastWorking: state(REMEMBERED),
  editor: set('general', 'Links and files', 'Editor for “Open in editor”', 'Only for Open in editor. System default uses each file’s usual app.'),
  geminiSignIn: state('Where the Gemini sign-in left off.'),
  chatSurface: set('general', 'New chats', 'New chats open as', 'Chat or Terminal. A project can choose its own.'),
  chatSurfaceChosen: state('Set with chatSurface once the person picks, so the old default can change.'),
  chatSurfaceByProject: place('project-menu', 'Project ⋯ Chat or Terminal'),
  lastSurfaceByProject: state(REMEMBERED),
  autoResumeClaude: set('general', 'After a restart', 'Claude terminals after a restart', 'Resume each chat when shown, or offer Resume.'),
  showShortcutHints: set('shortcuts', 'Hints', 'Show shortcut hints', 'A short reminder of a key after you use the mouse.'),
  shortcutHintMode: set('shortcuts', 'Hints', 'Hint style', 'How often a hint repeats.'),
  bypassNoticeDismissed: state('Set when the first Run without asking notice is closed or Don\'t show again is pressed.'),
  trustByProject: place('project-menu', 'Project ⋯ Trust…'),
  rememberModeChoice: set('permissions', 'New chats start in', 'New chats start in', 'Last used, or one fixed permission mode.'),
  permissionsIntroSeen: state('Set once when the permissions intro was shown.'),
  firstRunSeen: state('Set once when the first-run screen was shown.'),
  tuning: state('Holds the ten Fine tuning rows (tuning.*).'),
  'tuning.toastMs': adv('general', 'Fine tuning', 'Notice time', 'How long a notice stays, in milliseconds.'),
  'tuning.toastErrorMs': adv('general', 'Fine tuning', 'Error notice time', 'How long an error notice stays, in milliseconds.'),
  'tuning.toastMax': adv('general', 'Fine tuning', 'Notices at once', 'The most notices shown together.'),
  'tuning.undoToastMs': adv('general', 'Fine tuning', 'Undo time after closing a project', 'Milliseconds the Undo stays.'),
  'tuning.archiveToastMs': adv('general', 'Fine tuning', 'Undo time after archiving', 'Milliseconds the Undo stays.'),
  'tuning.tooltipDelayMs': adv('general', 'Fine tuning', 'Hover text delay', 'Milliseconds before a tooltip shows.'),
  'tuning.toolOutputLines': adv('general', 'Fine tuning', 'Tool output lines shown', 'Lines of a tool’s output before it folds.'),
  'tuning.toolDiffLines': adv('general', 'Fine tuning', 'Edit lines shown', 'Lines of an edit before it folds.'),
  'tuning.promptHistory': adv('general', 'Fine tuning', 'Prompts remembered', 'How many of your prompts ↑ can walk back through.'),
  'tuning.paletteResults': adv('general', 'Fine tuning', '⌘K results', 'The most results ⌘K lists.'),
  permissionsSeenGranted: state('The Mac permissions already seen as granted.'),
  permissionsDriftHidden: state('Mac permission changes the person dismissed.'),
  displaySize: set('appearance', 'Size', 'Display size', 'Auto follows the window width.'),
  displaySizeByWindow: set('appearance', 'Size', 'Use the size above here too', 'This window has its own size.'),
  chatColumns: set('appearance', 'Window', 'Chat columns', 'A wide window can show two or three chats.'),
  stopWithSingleEsc: set('shortcuts', 'Message box', 'Stop with a single Esc', 'Esc stops a running reply at once.'),
  terminalScrollback: adv('general', 'Terminals', 'Terminal scrollback', 'Lines a new terminal keeps.'),
  terminalCopyOnSelect: adv('general', 'Terminals', 'Copy on select', 'A selection in a terminal is copied at once.'),
  terminalFontStep: state('The terminal text size step, set with ⌘+ and ⌘− in a terminal.'),
  linkMode: set('general', 'Links and files', 'Open links in', 'The built-in browser, your browser, or ask each time.'),
  fileOpen: set('general', 'Links and files', 'Clicking a file opens', 'In IDX Details, or in your editor.'),
  openPins: state('Holds the pinned open place (openPins.file).'),
  'openPins.file': set('general', 'Links and files', 'Files open in the panel at', 'The tab of the side panel a file opens in.'),
  linkSites: set('general', 'Links and files', 'Sites with their own choice', 'Sites you told IDX how to open.'),
  runShellEnabled: set('permissions', 'Shell commands', 'Run and Paste on shell blocks', 'Buttons on a command in an answer.'),
  runShellConfirmAll: set('permissions', 'Shell commands', 'Ask before every Run', 'Not only for risky text.'),
  runShellOff: set('permissions', 'Shell commands', 'Ask first when a command…', 'Which risky kinds ask before Run.'),
  runShellCustom: set('permissions', 'Shell commands', 'Your own words', 'Words that make Run ask.'),
  browserSearch: adv('general', 'Browser', 'Search engine address', 'Used by the built-in browser’s address bar.'),
  browserStart: adv('general', 'Browser', 'New tab opens', 'The page a new browser tab starts on.'),
  browserAttachErrors: adv('general', 'Browser', 'Console errors to attach', 'How many a chat gets with a page.'),
  chatListPerProject: set('appearance', 'Chat list', 'Chats shown per project', 'The most chat rows under a project.'),
  chatOrder: set('appearance', 'Chat list', 'Chat order', 'Latest activity, or when each was created.'),
  chatAboutLine: retired(`The Line under each chat replaced it. ${VALUE_KEPT}`),
  chatHeaderLabels: set('appearance', 'Chat', 'Ticket and branch', 'Show ticket and branch in the chat header.'),
  chatAboutChars: retired(`The Line under each chat replaced it. ${VALUE_KEPT}`),
  endOfTurnSeconds: adv('general', 'Reply summary', 'Summarise replies longer than', 'Seconds before a reply ends with a summary card.'),
  endOfTurnSteps: adv('general', 'Reply summary', 'Or with at least this many steps', 'Steps before a reply ends with a summary card.'),
  stuckJobMinutes: set('notifications', 'Watch alerts', 'Mark a quiet background job as stuck after', 'How long a background job can print nothing before it is marked Possibly stuck.'),
  recapOn: set('general', 'Chats', 'Chat recap', 'A short catch-up when you return to a chat.'),
  recapMinutes: set('general', 'Chats', 'Show the recap after', 'Idle minutes before the recap shows.'),
  newChatSuggest: set('general', 'Chats', 'Suggest matching chats in New chat', 'Recent chats like what you type.'),
  autoParkStamps: state('Bookkeeping for the Auto-archive lab.'),
  cliMarkColour: set('appearance', 'Agent marks', 'Company colours', 'On by default. Monochrome follows the text colour.'),
  showRowModel: set('appearance', 'Chat list', 'Show model on chat rows', 'The short model name next to the agent mark.'),
  autoParkConfirmed: state('Set once by the first-use confirm of the Auto-archive lab.'),
  turnMarks: state('Per chat marks ("Come back to this", "Handled"), set from the chat.'),
  observerOff: state('Written by the Watch alert rows (observer.stuck, observer.failing).'),
  observerOn: state('Written by the Watch alert rows; Waiting has no control and its stored value is honoured.'),
  'observer.stuck': set('notifications', 'Watch alerts', 'Stuck: Working, but silent', 'A working chat that has printed nothing for a while.'),
  'observer.failing': set('notifications', 'Watch alerts', 'Failing: Same failures again and again', 'A chat that keeps failing the same way.'),
  parked: state('Archived chats, by id. Local only.'),
  sidebarItems: state('Holds the sidebar part rows (sidebarItems.*).'),
  'sidebarItems.modeBadge': set('appearance', 'Chat list', 'Mode badge on chat rows', 'Shows Run without asking or another mode on a chat.'),
  'sidebarItems.cliMark': set('appearance', 'Chat list', 'Agent mark on chat rows', 'A logo on every row, not only other agents.'),
  'sidebarItems.archived': retired('The sidebar Archived entry is gone (Projects › Archived replaces it). The stored value is kept and ignored.'),
  'sidebarItems.turnFilter': retired('The Inbox and the Needs-you group do this job. The stored value is kept and ignored.'),
  'sidebarItems.rowMeta': retired('The Line under each chat replaced it. The stored value is kept and ignored.'),
  sidebarFolds: state('Which sidebar sections are open. Reset with the sidebar.'),
  chatSections: state('The sections you made in the sidebar chat list and which chats are in them. Managed from the sidebar.'),
  observerLimits: state('Thresholds of the Watch rules; Over, Waiting and the like have no control and their stored values are honoured.'),
  observerSnooze: state('Per chat snooze, set from the chat.'),
  observerExpect: state('Per chat expectation, set from the chat.'),
  putAwayMigrated: state('Set once when archived chats were copied into Archive.'),
  putAwayArchived: state('Set once when chats an older version took out of the list were moved into Archive.'),
  simplerSeenAt: state('When this Mac first ran with Simpler on.'),
  rowLine: set('appearance', 'Chat list', 'Line under each chat', 'What the chat changed, or what you asked it.'),
  usageStrip: place('footer-menu', 'Sidebar footer limits meter, right-click “Hide limits meter” / “Show limits meter”'),
  usageCredit: place('activity', 'Activity › Limits, metered account card “Set balance”'),

  // ── Pseudo keys: stores that are not in prefs or the host's settings ─────────────────────────────────────────────────────
  theme: set('appearance', 'Colour scheme', 'Colour scheme', 'System follows this Mac.', { words: 'theme dark light mode night' }),
  mutedShortcuts: set('shortcuts', 'Hints', 'Muted hints', 'Hints you asked not to see again, each with a way back.'),

  // ── Actions: a button that changes or deletes stored data ────────────────────────────────────────────────────────────────
  'action:forgetCliMemory': set('profiles', 'agent cards', 'Forget remembered choices…', 'Clears what new chats remember for this agent.'),
  'action:resetShortcutHints': set('shortcuts', 'Hints', 'Reset shortcut hints', 'Shows every hint again.'),
  'action:detectAll': set('profiles', 'agent cards', 'Detect all', 'Looks for every agent again.'),
  'action:resetSavedKeys': adv('profiles', 'Reset saved keys', 'Reset saved keys', 'Forgets keys stored in the Keychain.'),
  'action:refreshLoginShell': set('diagnostics', 'Tools PATH', 'Refresh login shell', 'Reads your shell’s PATH again.'),
  'action:rebuildIndexes': set('diagnostics', 'Rebuild indexes', 'Rebuild search indexes', 'Rebuilds chat text and past chats search.'),
  'action:backupNow': set('data', 'Backups', 'Back up now', 'Copies your data to the backups folder.'),
  'action:importYantra': set('data', 'Import', 'Import from Yantra', 'Brings projects across from Yantra.'),
  'action:removeAllData': set('data', 'Remove all data', 'Remove all data', 'Deletes everything IDX stores. Asks you to type a name.'),
  'action:unmuteHint': set('shortcuts', 'Hints', 'Unmute a hint', 'Brings one muted hint back.'),
};

/** The keys with a home of this kind, for the tests and the index. */
export const homeKeys = (kind: Home['kind']): string[] => Object.keys(SETTING_HOMES).filter((k) => SETTING_HOMES[k]!.kind === kind);
/** The Settings homes of one entry, in the order written here (the order a page shows them is its own). */
export const settingsOf = (entry: SettingsEntryId): { key: string; home: Extract<Home, { kind: 'setting' }> }[] =>
  Object.entries(SETTING_HOMES).flatMap(([key, home]) => (home.kind === 'setting' && home.entry === entry ? [{ key, home }] : []));
