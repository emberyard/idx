/**
 * ticket 1876: the rule behind `resync.guard.test.ts`. A file keeps host data when it reads from the host (a method whose last part is one of
 * `READS`) or subscribes to a host event. Reads written inside `useAsync(...)` or `useLive(...)` are covered: both register themselves.
 * A new kind of read needs its word here.
 */
const READS = [
  'list', 'get', 'read', 'status', 'state', 'info', 'details', 'check', 'config', 'counts', 'countsByProject', 'updates', 'recent', 'folders',
  'search', 'summary', 'tree', 'scan', 'gitStatus', 'preview', 'board', 'links', 'timeline', 'spend', 'suggest', 'pending', 'measured', 'liveIds',
  'lastStatus', 'usage', 'models', 'results', 'recap', 'changes', 'overview', 'log', 'bypassLog', 'rules', 'providers', 'catalog', 'inventory',
  'cards', 'checks', 'cutOff', 'forks', 'messages', 'runningVersion', 'phoneState', 'chatOptionsInfo', 'badges', 'conflicts',
  'macStatus', 'ledgerHealth', 'claudeSignIns', 'commands', 'week', 'last', 'chatAwake', 'version', 'peek', 'session', 'chat', 'issue', 'snapshot',
  'snapshotPlan', 'rewindPlan', 'jobTail', 'canCopy', 'terminalChats', 'localOffer', 'lineWhy', 'history', 'transcript',
];
const READ_CALL = new RegExp(String.raw`\.call\(\s*'([A-Za-z]+(?:\.[A-Za-z]+)*\.(?:${READS.join('|')}))'`, 'g');
const EVENT = /\b(?:client|c|host)\??\.on\(\s*'([A-Za-z][A-Za-z._]*)'/g;

/** Removes comment lines and the arguments of `useAsync(` / `useLive(` calls, by bracket depth. */
function strip(text: string): string {
  const code = text.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n');
  let out = '';
  let at = 0;
  for (const m of code.matchAll(/\b(?:useAsync|useLive)(?:<[^()]*?>)?\(/g)) {
    if (m.index < at) continue;
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) depth += code[i] === '(' ? 1 : code[i] === ')' ? -1 : 0;
    out += code.slice(at, m.index);
    at = i;
  }
  return out + code.slice(at);
}

export function keepsHostData(text: string): string[] {
  const code = strip(text);
  return [...new Set([...[...code.matchAll(READ_CALL)].map((m) => m[1]!), ...[...code.matchAll(EVENT)].map((m) => `on:${m[1]}`)])];
}

export const registers = (text: string): boolean => /\b(?:useResync|useCatchUp|registerSource|registerTasks)\(/.test(text);

const CLICK = 'Read at the moment the person asks (a click, a menu or a dialog opening); nothing is kept past it.';
const ON_EVENT = 'The host setting is read when the event it handles arrives; nothing is kept.';
const COMMAND = 'A one-off command or notice from the host: there is nothing to read again, and a missed one is not replayed.';
const EDITOR = 'Holds text the person may be editing: filled when opened, never refilled under them.';
const SEARCH = 'Results of a search over chats saved on disk (or a past one of them): asked again as the person types or reopens.';
const SELF = 'Asks again by itself on a short timer or cache lifetime.';
const VIA_ASYNC = 'The read runs inside a useAsync in another function, which registers.';

/** Files that read or listen but keep nothing that can go stale, and why. */
export const RESYNC_EXCEPTIONS: Readonly<Record<string, string>> = {
  'accounts/SwitchAccount.tsx': CLICK,
  'browse/RowMenus.tsx': CLICK,
  'chat/IdleLine.tsx': 'asked once per idle chat, and asked again when the service is back (its `offline` dependency)',
  'chat/ChatRefLink.tsx': SELF,
  'shell/UpdateProgress.tsx': SELF,
  'chat/ForkToCli.tsx': CLICK,
  'chat/NoAnswerCard.tsx': CLICK,
  'chat/RetryAsk.tsx': CLICK,
  'chat/WorktreeDialogs.tsx': CLICK,
  'chat/copySession.ts': CLICK,
  'chat/useChatActionOps.ts': CLICK,
  'compare/CompareDialog.tsx': CLICK,
  'composer/Composer.tsx': CLICK,
  'composer/Pickers.tsx': CLICK,
  'composer/switcher/ModelSwitcher.tsx': CLICK,
  'settings/BackupsCard.tsx': CLICK,
  'settings/DataPrivacy.tsx': CLICK,
  'settings/Diagnostics.tsx': CLICK,
  'settings/IntelSettings.tsx': CLICK,
  'settings/SharedInstructions.tsx': CLICK,
  'settings/Toolbox.tsx': CLICK,
  'shell/restartSheetState.ts': CLICK,
  'store/actions.ts': CLICK,
  'store/agentSwitch.ts': CLICK,
  'sidebar/SupervisorEngine.tsx': ON_EVENT,
  'runwatch/RunWatchEngine.tsx': ON_EVENT,
  'attachments/AttachDeliveryEngine.tsx': COMMAND,
  'sidebar/SidebarFoldEngine.tsx': COMMAND,
  'settings/ChatChangedSetting.tsx': COMMAND,
  'shell/SignalsNotice.tsx': COMMAND,
  'browse/LimitOrder.tsx': EDITOR,
  'settings/WorkingRules.tsx': EDITOR,
  'settings/labExtras.tsx': EDITOR,
  'browse/AllChatsPage.tsx': SEARCH,
  'browse/indexNote.ts': SEARCH,
  'browse/ArchivedChat.tsx': CLICK,
  'projects/PastChatsTab.tsx': SEARCH,
  'recall/PastChatViewer.tsx': SEARCH,
  'palette/CommandPalette.tsx': SEARCH,
  'newchat/ChatSuggestions.tsx': SEARCH,
  'bgagents/BgAgentsDialog.tsx': SELF,
  'chat/branchBadge.tsx': SELF,
  'chat/ChatLinks.tsx': SELF,
  'compare/TryPage.tsx': SELF,
  'settings/HideStoredPasswords.tsx': SELF,
  'archive/useArchive.ts': VIA_ASYNC,
  'panel/FileTree.tsx': VIA_ASYNC,
  'settings/ClaudeCodePath.tsx': VIA_ASYNC,
  'settings/CursorSettings.tsx': VIA_ASYNC,
  'settings/DshSettings.tsx': VIA_ASYNC,
  'settings/GeminiCliPath.tsx': VIA_ASYNC,
  'settings/GrokCliPath.tsx': VIA_ASYNC,
  'settings/KimiSettings.tsx': VIA_ASYNC,
  'settings/OpenCodeSettings.tsx': VIA_ASYNC,
  'chat/RecapCard.tsx': 'The recap of how a chat stood when it was reopened; it is meant to be that snapshot.',
  'sidebar/EmptyChats.tsx': 'Its verdicts are keyed by the chat\'s last activity, so a chat that changed is read again.',
  'composer/shellMode.ts': 'Read again by VimSettingsLoad (composer/vimSettings.ts), which registers both.',
  'store/putAway.ts': 'A one-time copy of old flags; the snooze list itself is a registered source.',
  'terminal/transport.ts': 'Passes terminal events on; the terminal registry that consumes them registers.',
  'views/ViewWindow.tsx': 'Looks up a chat row it lacks once; the chat list is a registered source.',
  'accounts/signin.ts': 'A sign-in running while the engine restarts keeps reading "running": Check now and Close are on its row.',
};
