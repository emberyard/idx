/**
 * Working features are on when nobody has chosen. A missing row means on. A stored off stays off.
 * Nothing here writes a data folder. Exceptions stay off: money, data leaving this Mac, a vendor's terms, and anything that
 * archives, hides, moves, stops or removes the person's chats or files on its own.
 * Browser-safe: no node built-ins.
 */
import { PRODUCT_NAME } from './config.js';

/** Bump when an update should show the list once. A stored copy of this means it was shown. */
/** '2' (ticket 1383): Codex, smart titles, working rules, carrying on after a limit, shortcut hints and phone access are new on the list. */
/** '3' (ticket 1382): Carry on after a restart is new on the list, after '2' may already have been seen on Nightly. */
export const CAPABILITIES_REVISION = '3';
/** This window only. An existing install is not edited. */
export const CAPABILITIES_SEEN_KEY = 'idx.capabilitiesSeen';

export const CAPABILITIES_PAGE = {
  id: 'capabilities' as const,
  label: `What ${PRODUCT_NAME} can do`,
  icon: 'ListChecks',
  palette: `What ${PRODUCT_NAME} can do`,
  intro: 'Everything that works is on. A switch you turned off stays off.',
  /** IDX-1680: the heading of the closed fold that holds the rows with no switch of their own. */
  notesSection: 'Always on',
  showMe: 'Show me',
  groups: {
    agents: 'Agents on this Mac',
    chats: 'Chats',
    needs: 'Needs a yes first',
  },
  states: { on: 'On', off: 'Off', needs: 'Needs setup', always: 'Always on' },
  toastTitle: 'New things are on',
  toastBody: 'Working features are on. Each one has its switch in Settings, on the page it belongs to.',
  toastAction: 'Open Settings',
  firstRunHeading: 'On for you',
} as const;

/** Where a still-switchable lab is edited. An id that is missing stays on Labs (including a test row). */
export const LAB_HOMES = {
  'agents.codex': 'profiles',
  'opencode.venice-catalog': 'profiles',
  'chats.auto-park': 'general',
  'chats.started-elsewhere': 'data',
  'app.signals': 'data',
  'master.chat': 'general',
  'master.fresh': 'general',
  'usage.archive': 'data',
  'data.event-feed': 'data',
  'settings.cli-bridge': 'connections',
  'desktop.browser': 'phone',
  'phone.keep-awake': 'phone',
  'claude.code-mode': 'general',
  'ui.calm-screen': 'general',
} as const;
export type LabHomeId = keyof typeof LAB_HOMES;
export type LabHome = (typeof LAB_HOMES)[LabHomeId];

/** Drawn by their own card, so the placed list does not draw a second switch. */
export const LAB_ALREADY_DRAWN = ['settings.cli-bridge', 'app.signals'] as const;

export const labHome = (id: string): LabHome | 'labs' => (id in LAB_HOMES ? LAB_HOMES[id as LabHomeId] : 'labs');
/**
 * IDX-1327: agents the app does not offer yet, because its driver has not carried real work on this Mac. A held agent has no card on Agents and accounts,
 * no row on Labs, no switch on the capabilities page and no line in the Toolbox lists. Its lab ships Off and has no switch on screen while it is held.
 * To offer an agent again, take it out of this list: its switch comes back on the capabilities page and its card follows that switch.
 * Ticket 1383: Codex left the list after its real run (#1200); it is offered with its own switch.
 */
export const HELD_AGENTS: Readonly<Record<string, string>> = {};
export const agentHeld = (agentId: string): boolean => Object.hasOwn(HELD_AGENTS, agentId);
export const heldAgentLab = (agentId: string): string | null => (Object.hasOwn(HELD_AGENTS, agentId) ? HELD_AGENTS[agentId]! : null);
export const labHeld = (labId: string): boolean => (Object.values(HELD_AGENTS) as string[]).includes(labId);
export const labStaysInLabs = (id: string): boolean => labHome(id) === 'labs' && !labHeld(id);
export const labAlreadyDrawn = (id: string): boolean => (LAB_ALREADY_DRAWN as readonly string[]).includes(id);

export type CapGroup = keyof typeof CAPABILITIES_PAGE.groups;
export type CapShow =
  | { kind: 'settings'; section: string; key?: string; sectionName?: string }
  | { kind: 'activity' }
  | { kind: 'past' }
  | { kind: 'subagents' }
  | { kind: 'compare' };
export type CapControl =
  | { kind: 'lab'; labId: string }
  | { kind: 'setting'; key: string }
  /** A setting with named values: `on` is the safe value shown as On, `off` is Off. Unset means the catalogue default. */
  | { kind: 'choice'; key: string; on: string; off: string }
  /** A setting of this window (not the host): the window's own prefs. */
  | { kind: 'pref'; key: 'showShortcutHints' }
  | { kind: 'always' }
  | { kind: 'note' }
  | { kind: 'phone'; field: 'enabled' | 'lan' | 'away' };

export interface Capability {
  id: string;
  name: string;
  /** One plain line. */
  line: string;
  group: CapGroup;
  control: CapControl;
  /** What an unset switch means. */
  defaultOn: boolean;
  show: CapShow;
  /** Why it stays off, or why it is not ready. */
  reason?: string;
  /** Listed, and it stays off until it has been proven. */
  broken?: boolean;
  /** Ticket 1384: the agent this row offers; an On row says "Not installed" while that agent cannot run on this Mac. */
  agent?: 'codex' | 'kimi' | 'opencode';
}

const show = (section: string, key?: string, sectionName?: string): CapShow => ({ kind: 'settings', section, ...(key ? { key } : {}), ...(sectionName ? { sectionName } : {}) });

export const CAPABILITIES: readonly Capability[] = [
  { id: 'agents-talk', name: `Let agents talk to ${PRODUCT_NAME}`, line: 'An agent on this Mac can read and run the app through a local server.', group: 'agents', control: { kind: 'lab', labId: 'settings.cli-bridge' }, defaultOn: true, show: show('connections', undefined, `Let agents talk to ${PRODUCT_NAME}`) },
  { id: 'toolbox', name: 'Toolbox', line: 'The tools an agent can call: status, settings, projects, chats, and workers.', group: 'agents', control: { kind: 'setting', key: 'mcpReadTools' }, defaultOn: true, show: show('connections') },
  { id: 'chat-titles', name: 'Chat titles and text', line: 'An agent can read chat titles and the last answer.', group: 'agents', control: { kind: 'setting', key: 'mcpReadChats' }, defaultOn: true, show: show('connections', 'mcpReadChats') },
  { id: 'workers', name: 'Let a lead agent start workers', line: 'Each chat can start workers. Turn one chat off above its message box.', group: 'agents', control: { kind: 'always' }, defaultOn: true, show: { kind: 'subagents' } },
  { id: 'lead-news', name: 'Tell the lead chat about its workers', line: 'An idle lead gets one message when workers finish, fail or ask. It uses tokens.', group: 'agents', control: { kind: 'setting', key: 'tellLeadAboutWorkers' }, defaultOn: true, show: show('connections', 'tellLeadAboutWorkers') },
  { id: 'memories', name: 'Suggest memories', line: 'An agent may suggest something to remember. Nothing is kept until you keep it.', group: 'agents', control: { kind: 'setting', key: 'mcpProposeMemory' }, defaultOn: true, show: show('connections', 'mcpProposeMemory') },
  { id: 'project-memory', name: 'Project memory', line: 'A chat can search this project’s chats and text files. It stays on this Mac.', group: 'agents', control: { kind: 'setting', key: 'projectMemory' }, defaultOn: true, show: show('connections', 'projectMemory') },
  { id: 'vectors', name: 'Project memory vectors', line: 'Re-ranks that search with a small hash on this Mac. No cloud model.', group: 'agents', control: { kind: 'lab', labId: 'chats.memory-vectors' }, defaultOn: true, show: show('connections') },
  { id: 'kimi', agent: 'kimi', name: 'Kimi', line: 'Kimi is in the agent picker.', group: 'agents', control: { kind: 'setting', key: 'kimiEnabled' }, defaultOn: true, show: show('profiles', 'kimiEnabled') },
  { id: 'opencode', agent: 'opencode', name: 'OpenCode', line: 'OpenCode is in the agent picker.', group: 'agents', control: { kind: 'setting', key: 'opencodeEnabled' }, defaultOn: true, show: show('profiles', 'opencodeEnabled') },
  { id: 'deepseek', name: 'DeepSeek Harness', line: 'Listed with the other agents. A key is needed before a chat can run.', group: 'needs', control: { kind: 'note' }, defaultOn: false, reason: 'Save a DeepSeek key on Accounts before a chat runs.', show: show('profiles') },
  { id: 'run-watch', name: 'Watch running work', line: 'One list of what runs, flagging long runs, silence and no owner.', group: 'chats', control: { kind: 'lab', labId: 'run.watch' }, defaultOn: true, show: show('diagnostics') },
  { id: 'gemini-terminal', name: 'Gemini runs commands here', line: 'Gemini’s shell commands run here, after the usual approval.', group: 'agents', control: { kind: 'lab', labId: 'chats.gemini-terminal' }, defaultOn: true, show: show('profiles') },
  { id: 'past-chats', name: 'Chats can look up past chats', line: 'A chat can search and read past chats on this Mac.', group: 'chats', control: { kind: 'setting', key: 'recallTools' }, defaultOn: true, show: show('connections', 'recallTools') },
  { id: 'search', name: 'Search all past chats', line: 'Past chats are indexed on this Mac so search can find them.', group: 'chats', control: { kind: 'setting', key: 'recallIndex' }, defaultOn: true, show: { kind: 'past' } },
  { id: 'copy', name: 'A copy per chat', line: 'Workers get their own copy; tick Work in a copy on the branch chip for yours.', group: 'chats', control: { kind: 'lab', labId: 'chats.worktree-per-task' }, defaultOn: true, show: show('general') },
  { id: 'try', name: 'Try several ways', line: 'Run the same task a few ways and compare them.', group: 'chats', control: { kind: 'always' }, defaultOn: true, show: { kind: 'compare' } },
  { id: 'schedule', name: 'Scheduling', line: 'See work that is scheduled, and cancel it.', group: 'chats', control: { kind: 'always' }, defaultOn: true, show: { kind: 'activity' } },
  { id: 'subagents', name: 'Sub-agents', line: 'The workers a chat started, in one list.', group: 'chats', control: { kind: 'always' }, defaultOn: true, show: { kind: 'subagents' } },
  { id: 'memory-record', name: 'Chat memory record', line: 'After each reply, a short record of the goal, decisions, and files.', group: 'chats', control: { kind: 'lab', labId: 'chats.memory-record' }, defaultOn: true, show: show('rules') },
  { id: 'context', name: 'Context changes', line: 'Remembers what the chat was using after each reply.', group: 'chats', control: { kind: 'lab', labId: 'chats.context-changes' }, defaultOn: true, show: show('general') },
  { id: 'review', name: 'Review a shorter note', line: 'Asks you to check a compaction note before the next message.', group: 'chats', control: { kind: 'lab', labId: 'chats.context-review' }, defaultOn: true, show: show('general') },
  { id: 'started-agents', name: 'Agents a chat started', line: 'Lanes a chat ran on its own, under that chat, with their last status.', group: 'chats', control: { kind: 'lab', labId: 'chats.started-agents' }, defaultOn: true, show: show('general') },
  { id: 'work-list', name: 'Chats that hand out work', line: 'Off hides the CEO, Team Leads and work list. Nothing is deleted.', group: 'chats', control: { kind: 'lab', labId: 'master.chat' }, defaultOn: false, show: show('general') },
  { id: 'fresh-starts', name: 'Restart long coordinator chats with a brief', line: 'A long CEO or Team Lead chat starts anew, with a brief you can read.', group: 'chats', control: { kind: 'lab', labId: 'master.fresh' }, defaultOn: false, show: show('general') },
  { id: 'elsewhere', name: 'Chats started elsewhere', line: 'Lists chats each agent saved outside the app.', group: 'chats', control: { kind: 'lab', labId: 'chats.started-elsewhere' }, defaultOn: true, show: show('data') },
  { id: 'signals', name: 'Anonymous usage counts', line: 'Daily counts of which features are used. Never chats, files or names.', group: 'chats', control: { kind: 'lab', labId: 'app.signals' }, defaultOn: true, show: show('data', 'usageSignals', 'Anonymous usage counts') },
  { id: 'snapshots', name: 'Reply snapshots', line: 'Saves the project folder before and after each reply, so a reply can be undone.', group: 'chats', control: { kind: 'lab', labId: 'files.turn-snapshots' }, defaultOn: true, show: show('data') },
  { id: 'usage-archive', name: 'Keep a copy of agents\' chat files', line: 'Keeps a copy of agents\' chat files, so usage outlives their clean-up.', group: 'chats', control: { kind: 'lab', labId: 'usage.archive' }, defaultOn: true, show: show('data') },
  { id: 'event-feed', name: 'Daily event file', line: 'Writes each day\'s events to a file other apps can read, never chat text.', group: 'chats', control: { kind: 'lab', labId: 'data.event-feed' }, defaultOn: true, show: show('data') },
  { id: 'archive', name: 'Auto-archive old chats', line: 'Archives a chat after 7 idle days. Restore it from Archive.', group: 'needs', control: { kind: 'lab', labId: 'chats.auto-park' }, defaultOn: false, reason: 'Moving chats out of your lists needs your yes.', show: show('data') },
  // Ticket 1382: on by default. Limits keep it safe without a prompt (a day-old chat, a crash loop, a chat stopped by you stay put).
  { id: 'restart', name: 'Carry on after a restart', line: 'Chats that were working carry on by themselves. Chats waiting for you ask again.', group: 'chats', control: { kind: 'setting', key: 'autoContinueInterrupted' }, defaultOn: true, show: show('general', 'autoContinueInterrupted') },
  { id: 'tidy', name: 'Archive empty chats', line: 'A chat that never got a message is archived once it sits idle.', group: 'chats', control: { kind: 'setting', key: 'tidyEmptyChats' }, defaultOn: true, show: show('data', 'tidyEmptyChats') },
  { id: 'finished', name: 'Notify when a chat finishes', line: 'A notification when a reply finishes in a chat you are not looking at.', group: 'chats', control: { kind: 'setting', key: 'notifyFinished' }, defaultOn: true, show: show('notifications', 'notifyFinished') },
  { id: 'smart-titles', name: 'Smart titles', line: 'Busy chats get a short title and summary from a light Claude model.', group: 'chats', control: { kind: 'choice', key: 'smartTitles', on: 'claude', off: 'off' }, defaultOn: true, show: show('general', 'smartTitles') },
  { id: 'rules-extra', name: 'Working rules for every chat', line: 'Chats are told to save your waiting time and check real behaviour first.', group: 'chats', control: { kind: 'setting', key: 'workingRulesEnabled' }, defaultOn: true, show: show('rules') },
  { id: 'passing-retry', name: 'Carry on after a passing error', line: 'When the service is busy or the network drops, the chat carries on by itself, using your plan’s quota.', group: 'chats', control: { kind: 'setting', key: 'retryPassingErrors' }, defaultOn: true, show: show('general', 'retryPassingErrors') },
  { id: 'limit-continue', name: 'Carry on after a usage limit', line: 'At a limit reset the chat carries on by itself, using your plan’s quota.', group: 'chats', control: { kind: 'choice', key: 'limitContinueMode', on: 'auto', off: 'ask' }, defaultOn: true, show: show('general', 'limitContinueMode') },
  { id: 'shortcut-hints', name: 'Shortcut hints', line: 'A quiet tip, at most once a day, when a button you click has a key.', group: 'chats', control: { kind: 'pref', key: 'showShortcutHints' }, defaultOn: true, show: show('shortcuts', 'showShortcutHints') },
  { id: 'calm-screen', name: 'Calmer screen', line: 'One line per reply, a summary card and a smaller box.', group: 'chats', control: { kind: 'lab', labId: 'ui.calm-screen' }, defaultOn: true, show: show('general') },
  { id: 'guide', name: 'Guide', line: 'A short guide from Help and the command palette.', group: 'chats', control: { kind: 'lab', labId: 'help.guide' }, defaultOn: true, show: show('general') },
  { id: 'voice', name: 'Voice notes from the phone', line: 'A voice note on the phone comes back as text.', group: 'chats', control: { kind: 'lab', labId: 'phone.voice-notes' }, defaultOn: true, show: show('phone') },
  { id: 'run-chats', name: 'Run chats', line: 'An agent can start and message chats. That spends the account’s quota.', group: 'chats', control: { kind: 'setting', key: 'mcpControlChats' }, defaultOn: true, show: show('connections', 'mcpControlChats') },
  { id: 'autonomous', name: 'New chats run without asking', line: 'New chats would start in Run without asking.', group: 'needs', control: { kind: 'setting', key: 'autonomousStart' }, defaultOn: false, reason: 'Run without asking stays a choice on each chat.', show: show('permissions', 'autonomousStart') },
  { id: 'away-approvals', name: 'Allow requests while away', line: 'Caution requests could be allowed while no window is in front.', group: 'needs', control: { kind: 'setting', key: 'approvalCautionWhenAway' }, defaultOn: false, reason: 'Answering while you are away needs a yes.', show: show('permissions', 'approvalCautionWhenAway') },
  { id: 'daily', name: 'Daily check of each agent', line: 'Once a day, one small prompt would be sent to each installed agent.', group: 'needs', control: { kind: 'setting', key: 'dailyRealCliCheck' }, defaultOn: false, reason: 'That sends data off this Mac and uses quota.', show: show('diagnostics', 'dailyRealCliCheck') },
  { id: 'grok-claude', name: 'Grok loads Claude setup', line: 'Grok chats would also load Claude MCP servers, skills, and hooks.', group: 'needs', control: { kind: 'setting', key: 'grokUseClaudeSetup' }, defaultOn: false, reason: 'Those servers can send the chat off this Mac.', show: show('profiles', 'grokUseClaudeSetup') },
  { id: 'mac-apps', name: 'Control other Mac apps', line: 'Agents could script Mail and other apps.', group: 'needs', control: { kind: 'setting', key: 'agentsControlMacApps' }, defaultOn: false, reason: 'That can send data off this Mac.', show: show('permissions', 'agentsControlMacApps') },
  { id: 'intel', name: 'Write pointers into the project', line: 'A short block would be written into the project folder.', group: 'needs', control: { kind: 'setting', key: 'intelFilesEnabled' }, defaultOn: false, reason: 'That changes files you might commit. You see the text first.', show: show('rules', 'intelFilesEnabled') },
  { id: 'phone', name: 'Phone access', line: 'Your phone reaches this Mac over an encrypted link; pair it from Phone.', group: 'chats', control: { kind: 'phone', field: 'enabled' }, defaultOn: true, show: show('phone') },
  { id: 'lan', name: 'Home Wi-Fi for the phone', line: 'The phone page would also be reachable on your home network.', group: 'needs', control: { kind: 'phone', field: 'lan' }, defaultOn: false, reason: 'That exposes this Mac on the local network.', show: show('phone') },
  { id: 'away-address', name: 'Away address', line: 'A saved address lets you reach this Mac from elsewhere. You type it yourself.', group: 'needs', control: { kind: 'phone', field: 'away' }, defaultOn: false, reason: 'An address off this Mac needs one explicit yes.', show: show('phone') },
  { id: 'browser-chat', name: 'Browser chat', line: 'A chat page on the phone address. It stays off until you turn it on.', group: 'needs', control: { kind: 'lab', labId: 'desktop.browser' }, defaultOn: false, reason: 'The page is served on the phone address.', show: show('phone') },
  { id: 'phone-keep-awake', name: 'Keep the Mac awake for the phone', line: 'On the power adapter the Mac stays awake so the phone can reach it.', group: 'needs', control: { kind: 'lab', labId: 'phone.keep-awake' }, defaultOn: false, reason: 'It keeps the Mac awake while nothing is working.', show: show('phone') },
  { id: 'claude-code-mode', name: 'Code Mode (experimental, Claude Code)', line: 'Claude terminal chats start in its experimental Code Mode.', group: 'needs', control: { kind: 'lab', labId: 'claude.code-mode' }, defaultOn: false, reason: 'It is experimental and Claude Code may change or remove it.', show: show('profiles') },
  { id: 'codex', agent: 'codex', name: 'Codex as an agent', line: 'Codex is in the agent picker, and you approve each change it makes.', group: 'agents', control: { kind: 'lab', labId: 'agents.codex' }, defaultOn: true, show: show('profiles') },
  { id: 'venice-catalog', agent: 'opencode', name: 'Venice price and privacy', line: 'Venice models in the picker show price, privacy tier and an Uncensored mark.', group: 'agents', control: { kind: 'lab', labId: 'opencode.venice-catalog' }, defaultOn: true, show: show('profiles') },
];

/** A stored boolean wins. Anything else means the catalogue default. */
export function unsetMeans(stored: unknown, defaultOn: boolean): boolean {
  return typeof stored === 'boolean' ? stored : defaultOn;
}

export const capabilityById = (id: string): Capability | undefined => CAPABILITIES.find((c) => c.id === id);

/** ticket 1806: the quiet line on Home for what happened at launch (it replaces two toasts over the page). */
export const LAUNCH_NOTES = { dismiss: 'Dismiss' } as const;
