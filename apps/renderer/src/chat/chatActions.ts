import { CHAT_ACTIONS, CHAT_MEMORY, CHAT_STOP, STOP_ERROR, CLI_FEATURES, MENU_DANGER, MODEL_SWITCHER, OBSERVER, TURN, type ChatActionId, type ChatActionSurface, keysFor, type ShortcutId } from '#config';
import { Archive, ArrowDownToLine, BellOff, Mail, MessageCircleQuestion, Undo2, Columns2, Copy, GitBranch, GitFork, MessageSquare, Pencil, PictureInPicture2, Pin, PinOff, Play, PowerOff, RefreshCw, Rewind, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { MenuEntry } from '../ui';
import type { Message } from '../host/rpc';
import type { IdxState } from '../store/store';
import { isUnread, poppedSession } from '../store/selectors';
import { type ChatCli, chatCli, featureState } from './cliFeatures';
import { chatTerminalTab } from './chatTerminalTab';
import { isAntigravityAgent } from '../store/profiles';
import { asideReason } from '../aside/ask';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { chatTerminalToggle, type ChatTerminalToggle } from './chatTerminalToggle';
import { buildTimeline } from './timeline';
import { turnFor } from '../store/turn';
import { waitCauseOf } from '../store/needsYou';
import { measuredCost } from '../store/observer';
import { usePrefs } from '../theme/prefs';
import { lastAnswerMarkdown } from './transcriptMarkdown';
import { lastShellBlock } from './shellRun';
import { isSimpler, labs } from '../store/labs';

/*
 * ticket 529 (ticket 523 audit finding 5): THE chat-actions builder. One function turns a chat's state into the list of actions the chat
 * header menu, the sidebar chat row menu, the Chat menu in the menu bar and the command palette offer. Labels and keys come from
 * `CHAT_ACTIONS` (config.ts) and the shortcut table, never from a surface, so an action has one name and one key everywhere; a
 * surface only decides ORDER and grouping. An action that cannot apply right now is returned `disabled` with a `reason`
 * (ticket 473 rule: dimmed, never gone); an action a surface should not offer at all is left out by `CHAT_ACTIONS[id].on`.
 */

/** What a chat's state allows (plain data: tested without React). */
export interface ChatFacts {
  sessionId: string;
  cli: ChatCli | null;
  started: boolean;
  live: boolean;
  pinned: boolean;
  working: boolean;
  /** The chat in front of this window: the chat keys, Retry and Rewind act on it only. */
  inFront: boolean;
  /** This window IS the chat popped out. */
  inViewWindow: boolean;
  /** The view window the chat is popped out into (seen from the main window), if any. */
  poppedViewId: string | null;
  /** The chat is shown as the CLI's terminal now. */
  chatTerm: boolean;
  toggle: ChatTerminalToggle;
  hasMessages: boolean;
  /** The user prompt behind the last answer (what Retry sends again); null when there is no answer yet. */
  lastPromptId: string | null;
  hasAnswer: boolean;
  /** ticket 541: the last answer has a shell block Run can send (only worked out for the chat in front). */
  hasShellBlock: boolean;
  hasResume: boolean;
  /** ticket 502: whose turn it is: flagged to come back to, and whether the next move is the person's (and why). */
  flagged: boolean;
  /** ticket 514: Watch alerts are snoozed, the person gave an expectation, the CLI reports cost for this chat. */
  snoozed?: boolean;
  expecting?: boolean;
  reportsCost?: boolean;
  turn: 'you' | 'ai' | 'idle' | 'unknown' | null;
  turnCause: string | null;
  /** ticket 617: parked ("Done with this"); absent = not known to this surface. */
  parked?: boolean;
  /** ticket 698: the chat is snoozed (in the "N snoozed" fold until its time or its reply). */
  chatSnoozed?: boolean;
  /** ticket 737: Labs ▸ Simpler layout is on: one Put away / Bring back replaces park, snooze, come back and mark handled; no Watch alerts rows. Absent = off. */
  simpler?: boolean;
  /** ticket 460 A3: Labs ▸ Chat memory record allows this chat's project (Fork to another CLI is offered). */
  forkToCli?: boolean;
  /** ticket 1587 (rename): a CEO or Team Lead chat that carries the person's own name (Use the default name is offered). */
  masterNamed?: boolean;
  /** ticket 1753: the chat waits on you because it failed (a red Needs you mark the person can clear). Absent = no. */
  errorWaiting?: boolean;
  /** ticket 1887: why a side question cannot be asked about this chat now; absent = it can. */
  asideReason?: string;
  /** ticket 1879: the chat waits on the person (a request or an error), and whether it already carries the New reply mark. */
  waiting?: boolean;
  unread?: boolean;
  /** ticket 1587: a CEO or Team Lead chat: always pinned (no Pin row), not archived from a menu. */
  coordinator?: boolean;
  /** ticket 1587: a CEO or Team Lead with no chat yet (a draft until the first send): it can leave for its own window; nothing else applies. */
  draft?: boolean;
}

/** What each action does. Optional ones are left out of the list when a surface cannot run them. */
export interface ChatActionOps {
  rename(): void;
  /** ticket 1587 (rename): clear the person's own name of a coordinator chat. */
  useDefaultName?(): void;
  pin(pinned: boolean): void;
  fork(): void;
  /** Fork where the agent cannot copy a chat: a new chat on the same account with the hand-off summary in the box. */
  forkSummary?(): void;
  /** ticket 460 A3: Fork to another CLI (opens its dialog). */
  forkTo?(): void;
  /** ticket 1697: open the model picker on the other agents; a pick opens a new chat draft with a brief in the box (nothing is sent). */
  continueElsewhere?(): void;
  retry(promptId: string): void;
  rewind(): void;
  stop(): void;
  /** ticket 1753: clear the failed chat's Needs you mark (the chat and its text stay). */
  dismissError?(): void;
  /** ticket 1879 */
  markUnread?(): void;
  archive(): void;
  popOut(): void;
  /** `viewId` is the popped-out window seen from the main window; null inside that window. */
  dockBack(viewId: string | null): void;
  goToWindow?(viewId: string): void;
  showTerminal(): void;
  showChat(): void;
  openColumn?: (() => void) | null;
  copyAnswer?(): void;
  /** ticket 541: Run the last shell block of the last answer in a project terminal. */
  runShell?(): void;
  copyTranscript?(): void;
  copyMarkdown?(): void;
  copyId?(): void;
  copyResume?(): void;
  /** A chat already put away (snoozed, or parked by an older build) comes back. */
  bringBack?(): void;
  /** Summarise this chat now. */
  summarise?(): void;
  /** ticket 1887 */
  sideQuestion?(): void;
}

export interface ChatAction {
  id: ChatActionId;
  /** The id a menu entry carries (stable: tests, harnesses and focus restore read them). */
  entryId: string;
  label: string;
  icon?: LucideIcon;
  /** The key, from the shortcut table; only for the chat in front (the keys act on it). */
  keys?: string;
  disabled: boolean;
  /** Why it is dimmed, or a quiet hint while it is available. */
  description?: string;
  /** The words of the dimmed state only. */
  reason?: string;
  run(): void;
  /** A header action that opens a list (Copy session as Markdown). */
  submenu?: MenuEntry[];
  /** ticket 587: changes or ends something; its menu row is a danger row (separator above, shield, consequence line). */
  destructive?: true;
  /** ticket 1879: a dimmed row the short menus keep, so its reason can be read. */
  stays?: true;
}

/** The actions that are danger rows, with the line that says what changes and whether it can be undone. */
const DANGER: Partial<Record<ChatActionId, string>> = { retry: MENU_DANGER.retry, rewind: MENU_DANGER.rewind, stop: MENU_DANGER.stop, archive: MENU_DANGER.archive };

const ICON: Partial<Record<ChatActionId, LucideIcon>> = {
  rename: Pencil, sideQuestion: MessageCircleQuestion, pin: Pin, unpin: PinOff, fork: GitFork, forkTo: GitBranch, markUnread: Mail, retry: RefreshCw, rewind: Rewind, stop: PowerOff, dismissError: BellOff, archive: Archive,
  showTerminal: SquareTerminal, showChat: MessageSquare, popOut: PictureInPicture2, dockBack: ArrowDownToLine, goToWindow: PictureInPicture2,
  openColumn: Columns2, copyAnswer: Copy, runShell: Play, copyTranscript: Copy, copyMarkdown: Copy, copyId: Copy, copyResume: Copy, bringBack: Undo2,
};
const ENTRY_ID: Partial<Record<ChatActionId, string>> = {
  stop: 'stop-chat', popOut: 'pop-out', dockBack: 'dock-back', goToWindow: 'go-to-window', openColumn: 'open-column', copyTranscript: 'copy',
  copyMarkdown: 'copy-session-md', unpin: 'pin', copyAnswer: 'copy-answer', copyId: 'copy-id', copyResume: 'copy-resume', showTerminal: 'show-terminal', showChat: 'show-chat',
};
const R = CHAT_ACTIONS.reasons;

/** The facts of a chat, read from the store state. `answers` is the one costly part; callers build actions only when a menu opens. */
export function chatFacts(st: IdxState, sessionId: string, o: { inFront: boolean; resume: string | null }): ChatFacts | null {
  const session = st.sessions[sessionId];
  if (!session) return null;
  const inViewWindow = st.windowKind === 'view';
  const messages: readonly Message[] = st.messages[sessionId] ?? [];
  const turn = turnFor(st, session, usePrefs.getState().turnMarks, Date.now());
  const answer = o.inFront ? buildTimeline(messages, false).findLast((i) => i.kind === 'text' && i.answer) : undefined;
  const lastAnswer = answer?.kind === 'text' ? answer.answer : undefined;
  const noAside = asideReason(st, sessionId);
  return {
    sessionId, cli: chatCli(session.kind, session.kind === 'gemini' && isAntigravityAgent(st.profiles.find((p) => p.id === session.profileId))), started: session.providerSessionId !== undefined, live: st.live[sessionId] === true, pinned: session.pinned === true,
    working: session.status === 'working', inFront: o.inFront, inViewWindow, poppedViewId: poppedSession(st, session.projectId, sessionId)?.id ?? null,
    chatTerm: chatTerminalTab(st, session.projectId, sessionId) !== undefined, toggle: chatTerminalToggle({ kind: session.kind, providerSessionId: session.providerSessionId, status: session.status, handedOff: session.handoff !== undefined }, { inViewWindow }),
    hasMessages: messages.length > 0, lastPromptId: lastAnswer?.promptId ?? null, hasAnswer: lastAnswer !== undefined, hasShellBlock: o.inFront && lastShellBlock(lastAnswerMarkdown(messages) ?? '') !== null, hasResume: o.resume !== null,
    snoozed: (usePrefs.getState().observerSnooze[sessionId] ?? 0) > Date.now(), expecting: usePrefs.getState().observerExpect[sessionId] !== undefined, reportsCost: measuredCost(messages, session.kind) !== null,
    flagged: turn?.flagged === true, turn: turn?.turn ?? null, turnCause: turn?.cause ?? null,
    parked: usePrefs.getState().parked[sessionId] !== undefined,
    chatSnoozed: st.snoozes[sessionId] !== undefined,
    simpler: isSimpler(),
    errorWaiting: waitCauseOf(st, session) === 'error',
    ...(noAside === null ? {} : { asideReason: noAside }),
    waiting: waitCauseOf(st, session) !== null, unread: isUnread(st, sessionId),
    forkToCli: labs.allows(CHAT_MEMORY.labId, { projectId: session.projectId }),
    masterNamed: session.role === 'master' && session.masterName !== undefined,
    ...(session.role === 'master' ? { coordinator: true } : {}),
  };
}

/** ticket 1587: the facts of a CEO or Team Lead that has no chat yet. `poppedViewId` is the window it already has, if any. */
export function coordinatorDraftFacts(o: { inFront: boolean; poppedViewId: string | null; inViewWindow: boolean }): ChatFacts {
  return {
    sessionId: '', cli: null, started: false, live: false, pinned: true, working: false, inFront: o.inFront, inViewWindow: o.inViewWindow, poppedViewId: o.poppedViewId, chatTerm: false,
    toggle: { state: 'hidden' } as ChatTerminalToggle, hasMessages: false, lastPromptId: null, hasAnswer: false, hasShellBlock: false, hasResume: false, flagged: false, turn: null, turnCause: null,
    coordinator: true, draft: true, asideReason: SIDE_QUESTION.copy.notStarted,
  };
}

/**
 * The actions of one chat for one surface, in the table's order. Surfaces pick and group them with `entriesFor`.
 * `Pin` / `Unpin`, `Pop out` / `Dock back` and `Show terminal` / `Show chat` are one action each, named by the chat's state.
 */
export function buildChatActions(surface: ChatActionSurface, f: ChatFacts, ops: ChatActionOps): ChatAction[] {
  const out: ChatAction[] = [];
  const add = (id: ChatActionId, run: () => void, o: { disabled?: boolean; reason?: string; hint?: string; submenu?: MenuEntry[]; stays?: boolean } = {}): void => {
    const row = CHAT_ACTIONS[id] as { label: string; shortcut?: ShortcutId; on: readonly ChatActionSurface[] };
    if (!row.on.includes(surface)) return;
    const disabled = o.disabled === true;
    const description = disabled ? o.reason : (o.hint ?? DANGER[id]);
    out.push({
      id, entryId: ENTRY_ID[id] ?? id, label: row.label, disabled, run: disabled ? () => undefined : run,
      ...(ICON[id] ? { icon: ICON[id] } : {}),
      ...(row.shortcut && f.inFront ? { keys: keysFor(row.shortcut) } : {}),
      ...(description ? { description } : {}),
      ...(disabled && o.reason ? { reason: o.reason } : {}),
      ...(disabled && o.stays ? { stays: true as const } : {}),
      ...(o.submenu ? { submenu: o.submenu } : {}),
      ...(DANGER[id] ? { destructive: true as const } : {}),
    });
  };
  add('rename', ops.rename, f.draft ? { disabled: true, reason: R.draftRename } : {});
  if (f.masterNamed && ops.useDefaultName) add('useDefaultName', ops.useDefaultName);
  if (!f.coordinator) add(f.pinned ? 'unpin' : 'pin', () => ops.pin(!f.pinned)); // a CEO / Team Lead is always pinned: it has its own row
  addMarkUnread(f, ops, add);
  addPutAway(f, ops, add);
  addTail(f, ops, add);
  return out;
}

type Add = (id: ChatActionId, run: () => void, o?: { disabled?: boolean; reason?: string; hint?: string; submenu?: MenuEntry[]; stays?: boolean }) => void;

/** ticket 1879: dimmed with the reason (and kept in the short menus) while the chat works or waits on the person. */
function addMarkUnread(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  if (!ops.markUnread || f.draft) return;
  const busy = f.waiting ? R.waitingOnYou : f.working ? R.turnRunning : undefined;
  const reason = busy ?? (f.unread ? R.alreadyUnread : undefined);
  add('markUnread', ops.markUnread, reason ? { disabled: true, reason, stays: busy !== undefined } : {});
}

/**
 * One way to take a chat out of view: Archive (in the tail). Nothing new is put away from a menu any more; a chat that is already put away
 * (snoozed, or parked by an older build) keeps its Bring back here, and the engine and its stored data are untouched.
 */
function addPutAway(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  if (!ops.bringBack) return;
  if (f.chatSnoozed || f.parked) add('bringBack', ops.bringBack);
}

/** Every chat action after Put away. */
function addTail(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  // Fork is Claude-only (the host forks Claude history); ticket 473: other CLIs keep the row, dimmed with the reason.
  const fork = f.cli === null ? { reason: CLI_FEATURES.unavailable } : featureState(f.cli, 'fork');
  if ('reason' in fork && f.cli !== null && ops.forkSummary) {
    // no native fork: the same row starts a new chat on this agent from the hand-off summary (the app's own fork).
    const ready = f.started || f.hasMessages;
    add('fork', ops.forkSummary, { disabled: !ready, ...(ready ? { hint: R.forkBySummary(CLI_FEATURES.names[f.cli]) } : { reason: R.nothingToFork }) });
  } else {
    const forkReason = 'reason' in fork ? fork.reason : !f.started ? R.nothingToFork : undefined;
    add('fork', ops.fork, { disabled: forkReason !== undefined, ...(forkReason ? { reason: forkReason } : { hint: 'Copy into a new chat' }) });
  }
  // ticket 1887: kept, dimmed with the reason, where it cannot be asked.
  if (ops.sideQuestion) add('sideQuestion', ops.sideQuestion, f.asideReason ? { disabled: true, reason: f.asideReason, stays: true } : {});
  // ticket 460 A3: hand the chat to another CLI, behind Labs ▸ Chat memory record. Any CLI with something said or started.
  if (ops.forkTo && f.forkToCli) {
    const ready = f.started || f.hasMessages;
    add('forkTo', ops.forkTo, { disabled: !ready, ...(ready ? {} : { reason: R.forkToCliOnly }) });
  }
  // ticket 1697: the same hand-off without the Labs switch, from the model picker (the person chooses the agent and the model there).
  if (ops.continueElsewhere) {
    const ready = f.started || f.hasMessages;
    add('continueElsewhere', ops.continueElsewhere, { disabled: !ready, ...(ready ? { hint: MODEL_SWITCHER.copy.continueElsewhere.rowHint } : { reason: R.forkToCliOnly }) });
  }
  // Retry and Rewind work on the transcript in front; a chat in its own window has no transcript here.
  const where = !f.inFront ? R.notInFront : f.poppedViewId !== null && !f.inViewWindow ? R.inOwnWindow : undefined;
  const retryReason = where ?? (f.working ? R.turnRunning : f.lastPromptId === null ? R.nothingToRetry : undefined);
  add('retry', () => { if (f.lastPromptId) ops.retry(f.lastPromptId); }, { disabled: retryReason !== undefined, ...(retryReason ? { reason: retryReason } : {}) });
  const rewindReason = where ?? (!f.hasMessages ? R.nothingToRewind : undefined);
  add('rewind', ops.rewind, { disabled: rewindReason !== undefined, ...(rewindReason ? { reason: rewindReason } : {}) });
  // ticket 232: frees this chat's memory and keeps it in the list; a busy chat asks first.
  add('stop', ops.stop, { disabled: !f.live, ...(f.live ? {} : { reason: CHAT_STOP.copy.menuAlready }) });
  // ticket 1753: a failed chat can clear its red mark; the row stays in place, dimmed with the reason, when there is none.
  if (ops.dismissError) add('dismissError', ops.dismissError, f.errorWaiting ? { hint: STOP_ERROR.dismissHint } : { disabled: true, reason: R.noError });
  add('archive', ops.archive, f.coordinator ? { disabled: true, reason: R.coordinatorArchive } : {});
  if (ops.summarise) {
    const ready = f.hasMessages || f.started;
    add('summarise', ops.summarise, { disabled: !ready, ...(ready ? {} : { reason: R.nothingToSummarise }) });
  }
  // ticket 7: one window per chat. In its window or popped out: Dock back; else Pop out.
  if (f.inViewWindow || f.poppedViewId !== null) {
    if (f.poppedViewId !== null && ops.goToWindow) add('goToWindow', () => ops.goToWindow?.(f.poppedViewId!));
    add('dockBack', () => ops.dockBack(f.poppedViewId));
  } else add('popOut', ops.popOut);
  // The Chat | Terminal switch of the header, as a menu action: the same conversation in the CLI's own terminal.
  if (f.toggle.state !== 'hidden') {
    const t = f.toggle;
    if (f.chatTerm) add('showChat', ops.showChat);
    else add('showTerminal', ops.showTerminal, { disabled: t.state === 'disabled', ...(t.state === 'disabled' ? { reason: t.reason } : { hint: t.hint }) });
  }
  if (ops.copyAnswer) add('copyAnswer', ops.copyAnswer, { disabled: f.inFront && !f.hasAnswer, reason: R.copyEmpty });
  if (ops.runShell) add('runShell', ops.runShell, { disabled: f.inFront && !f.hasShellBlock, reason: R.noShellBlock });
  // A terminal chat has no stored messages; its text is the CLI's own transcript, which exists once the CLI session has started (as before ticket 529, which never dimmed these).
  const nothingToCopy = !f.hasMessages && !f.started;
  if (ops.copyTranscript) add('copyTranscript', ops.copyTranscript, { disabled: nothingToCopy, reason: R.copyEmpty });
  if (ops.copyMarkdown) add('copyMarkdown', ops.copyMarkdown, { disabled: nothingToCopy, reason: R.copyEmpty });
  if (f.draft) add('openColumn', () => undefined, { disabled: true, reason: R.draftBeside });
  else if (ops.openColumn) add('openColumn', ops.openColumn);
  if (ops.copyId) add('copyId', ops.copyId);
  if (ops.copyResume && f.hasResume) add('copyResume', ops.copyResume);
}

/** Menu entries for `ids`, in that order (ids this surface does not have are skipped). A header-only submenu is attached by the caller. */
export function chatMenuEntries(actions: readonly ChatAction[], ids: readonly ChatActionId[], extra: Partial<Record<ChatActionId, MenuEntry[]>> = {}): MenuEntry[] {
  return ids.flatMap((id): MenuEntry[] => {
    const a = actions.find((x) => x.id === id || (id === 'pin' && x.id === 'unpin'));
    if (!a) return [];
    const submenu = extra[id] ?? a.submenu;
    return [{
      kind: 'item', id: a.entryId, label: a.label, ...(a.icon ? { icon: a.icon } : {}), ...(a.keys ? { keys: a.keys } : {}),
      ...(a.disabled ? { disabled: true } : {}), ...(a.stays ? { stays: true } : {}), ...(a.destructive ? { destructive: true } : {}), ...(a.description ? { description: a.description } : {}),
      ...(submenu ? { submenu } : {}), onSelect: submenu ? () => undefined : a.run,
    }];
  });
}
