import { CHAT_ACTIONS, CHAT_MEMORY, CHAT_STOP, CLI_FEATURES, MENU_DANGER, OBSERVER, PUT_AWAY, SNOOZE, type SnoozePresetId, TURN, type ChatActionId, type ChatActionSurface, keysFor, type ShortcutId } from '#config';
import { AlarmClock, Archive, ArrowDownToLine, CheckCheck, CircleCheckBig, Undo2, Columns2, Copy, Flag, FlagOff, GitBranch, GitFork, MessageSquare, Pencil, PictureInPicture2, Pin, PinOff, Play, PowerOff, RefreshCw, Rewind, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { MenuEntry } from '../ui';
import type { Message } from '../host/rpc';
import type { IdxState } from '../store/store';
import { poppedSession } from '../store/selectors';
import { type ChatCli, chatCli, featureState } from './cliFeatures';
import { chatTerminalTab } from './ChatTerminal';
import { isAntigravity } from '../store/profiles';
import { chatTerminalToggle, type ChatTerminalToggle } from './chatTerminalToggle';
import { buildTimeline } from './timeline';
import { turnFor } from '../store/turn';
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
}

/** What each action does. Optional ones are left out of the list when a surface cannot run them. */
export interface ChatActionOps {
  rename(): void;
  pin(pinned: boolean): void;
  fork(): void;
  /** ticket 460 A3: Fork to another CLI (opens its dialog). */
  forkTo?(): void;
  retry(promptId: string): void;
  rewind(): void;
  stop(): void;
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
  /** ticket 502: flag the chat to come back to (`reminderId` from `TURN.flag.reminders`), clear the flag, or mark its finished reply handled. */
  comeBack?(reminderId: string): void;
  clearComeBack?(): void;
  markHandled?(): void;
  /** ticket 617: Done with this (park) / Bring back to the list. */
  park?(): void;
  unpark?(): void;
  /** ticket 698: Snooze for a `SNOOZE.presets` id ("Pick a time" opens the dialog) and Wake now. */
  snoozePreset?(id: SnoozePresetId): void;
  wakeNow?(): void;
  /** ticket 514: Watch alerts of this chat: snooze for `OBSERVER.snooze[].id`, stop snoozing; say what to expect (minutes or dollars), clear it. */
  snooze?(id: string): void;
  clearSnooze?(): void;
  /** ticket 737 (Simpler layout): Put away for a `PUT_AWAY.presets` id (plain = until it replies; "Pick a time" opens its dialog) and Bring back. */
  putAway?(id: SnoozePresetId): void;
  bringBack?(): void;
  expectTime?(minutes: number): void;
  expectCost?(usd: number): void;
  clearExpect?(): void;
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
}

/** The actions that are danger rows, with the line that says what changes and whether it can be undone. */
const DANGER: Partial<Record<ChatActionId, string>> = { retry: MENU_DANGER.retry, rewind: MENU_DANGER.rewind, stop: MENU_DANGER.stop, archive: MENU_DANGER.archive };

const ICON: Partial<Record<ChatActionId, LucideIcon>> = {
  rename: Pencil, pin: Pin, unpin: PinOff, fork: GitFork, forkTo: GitBranch, retry: RefreshCw, rewind: Rewind, stop: PowerOff, archive: Archive,
  showTerminal: SquareTerminal, showChat: MessageSquare, popOut: PictureInPicture2, dockBack: ArrowDownToLine, goToWindow: PictureInPicture2,
  openColumn: Columns2, copyAnswer: Copy, runShell: Play, copyTranscript: Copy, copyMarkdown: Copy, copyId: Copy, copyResume: Copy, comeBack: Flag, clearComeBack: FlagOff, markHandled: CheckCheck, park: CircleCheckBig, unpark: Undo2, snoozeChat: AlarmClock, wakeChat: AlarmClock, putAway: AlarmClock, bringBack: Undo2,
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
  return {
    sessionId, cli: chatCli(session.kind, session.kind === 'gemini' && isAntigravity(st.profiles.find((p) => p.id === session.profileId))), started: session.providerSessionId !== undefined, live: st.live[sessionId] === true, pinned: session.pinned === true,
    working: session.status === 'working', inFront: o.inFront, inViewWindow, poppedViewId: poppedSession(st, session.projectId, sessionId)?.id ?? null,
    chatTerm: chatTerminalTab(st, session.projectId, sessionId) !== undefined, toggle: chatTerminalToggle({ kind: session.kind, providerSessionId: session.providerSessionId, status: session.status, handedOff: session.handoff !== undefined }, { inViewWindow }),
    hasMessages: messages.length > 0, lastPromptId: lastAnswer?.promptId ?? null, hasAnswer: lastAnswer !== undefined, hasShellBlock: o.inFront && lastShellBlock(lastAnswerMarkdown(messages) ?? '') !== null, hasResume: o.resume !== null,
    snoozed: (usePrefs.getState().observerSnooze[sessionId] ?? 0) > Date.now(), expecting: usePrefs.getState().observerExpect[sessionId] !== undefined, reportsCost: measuredCost(messages) !== null,
    flagged: turn?.flagged === true, turn: turn?.turn ?? null, turnCause: turn?.cause ?? null,
    parked: usePrefs.getState().parked[sessionId] !== undefined,
    chatSnoozed: st.snoozes[sessionId] !== undefined,
    simpler: isSimpler(),
    forkToCli: labs.allows(CHAT_MEMORY.labId, { projectId: session.projectId }),
  };
}

/**
 * The actions of one chat for one surface, in the table's order. Surfaces pick and group them with `entriesFor`.
 * `Pin` / `Unpin`, `Pop out` / `Dock back` and `Show terminal` / `Show chat` are one action each, named by the chat's state.
 */
export function buildChatActions(surface: ChatActionSurface, f: ChatFacts, ops: ChatActionOps): ChatAction[] {
  const out: ChatAction[] = [];
  const add = (id: ChatActionId, run: () => void, o: { disabled?: boolean; reason?: string; hint?: string; submenu?: MenuEntry[] } = {}): void => {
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
      ...(o.submenu ? { submenu: o.submenu } : {}),
      ...(DANGER[id] ? { destructive: true as const } : {}),
    });
  };
  add('rename', ops.rename);
  add(f.pinned ? 'unpin' : 'pin', () => ops.pin(!f.pinned));
  if (f.simpler) addPutAway(f, ops, add);
  else addLegacyLifecycle(f, ops, add);
  addTail(f, ops, add);
  return out;
}

type Add = (id: ChatActionId, run: () => void, o?: { disabled?: boolean; reason?: string; hint?: string; submenu?: MenuEntry[] }) => void;

/**
 * ticket 737 (Simpler layout): the one lifecycle pair. Put away (until it replies, or a time; the snooze engine) while the chat is listed; Bring back
 * while it is put away (snoozed, or parked by an older build). Not offered while the chat waits on the person: Needs you lists it anyway.
 */
function addPutAway(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  if (!ops.putAway || !ops.bringBack) return;
  const { putAway, bringBack } = ops;
  if (f.chatSnoozed || f.parked) { add('bringBack', bringBack); return; }
  const reason = f.turn === 'you' && TURN.blockers.includes(f.turnCause as never) ? R.answerFirst : undefined;
  const label = (id: SnoozePresetId): string => (id === 'reply' ? PUT_AWAY.copy.untilReply : SNOOZE.presets.find((x) => x.id === id)!.label);
  add('putAway', () => putAway(PUT_AWAY.presets[0]!), {
    disabled: reason !== undefined, ...(reason ? { reason } : {}),
    submenu: PUT_AWAY.presets.map((id) => ({ kind: 'item', id: `put-away-${id}`, label: label(id), onSelect: () => putAway(id) } satisfies MenuEntry)),
  });
}

/** The lifecycle rows before ticket 737 (Simpler layout off): come back, mark handled, park, snooze, Watch alerts, expectations. */
function addLegacyLifecycle(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  // ticket 502: whose turn it is. Come back to this (a flag, optional reminder) / Clear come-back flag, and Mark as handled for a finished reply.
  if (ops.comeBack && ops.clearComeBack && ops.markHandled) {
    const { comeBack, clearComeBack, markHandled } = ops;
    if (f.flagged) add('clearComeBack', clearComeBack);
    else add('comeBack', () => comeBack('none'), { submenu: TURN.flag.reminders.map((r) => ({ kind: 'item', id: `come-back-${r.id}`, label: r.label, onSelect: () => comeBack(r.id) } satisfies MenuEntry)) });
    const handledReason = f.turn === 'you' ? (f.turnCause === 'finished' ? undefined : R.answerFirst) : R.notWaiting;
    add('markHandled', markHandled, { disabled: handledReason !== undefined, ...(handledReason ? { reason: handledReason } : {}) });
  }
  // ticket 617: Done with this (park): out of the lists until it needs you or works again. Not while it works or waits on you (it would come straight back).
  if (ops.park && ops.unpark) {
    const { park, unpark } = ops;
    if (f.parked) add('unpark', unpark);
    else {
      const parkReason = f.working ? R.turnRunning : f.turn === 'you' && TURN.blockers.includes(f.turnCause as never) ? R.answerFirst : undefined;
      add('park', park, { disabled: parkReason !== undefined, ...(parkReason ? { reason: parkReason } : {}) });
    }
  }
  // ticket 698: Snooze (1 hour, This evening, Tomorrow morning, Until it replies, Pick a time) / Wake now. A chat that waits on you is listed anyway, so it is not offered.
  if (ops.snoozePreset && ops.wakeNow) {
    const { snoozePreset, wakeNow } = ops;
    if (f.chatSnoozed) add('wakeChat', wakeNow);
    else {
      const reason = f.turn === 'you' && TURN.blockers.includes(f.turnCause as never) ? R.answerFirst : undefined;
      add('snoozeChat', () => snoozePreset(SNOOZE.presets[0].id), {
        disabled: reason !== undefined, ...(reason ? { reason } : {}),
        submenu: SNOOZE.presets.map((x) => ({ kind: 'item', id: `snooze-chat-${x.id}`, label: x.label, onSelect: () => snoozePreset(x.id) } satisfies MenuEntry)),
      });
    }
  }
  // ticket 514: Watch alerts for this chat.
  if (ops.snooze && ops.clearSnooze) {
    const { snooze, clearSnooze } = ops;
    if (f.snoozed) add('clearSnooze', clearSnooze);
    else add('snooze', () => snooze(OBSERVER.snooze[0]!.id), { submenu: OBSERVER.snooze.map((x) => ({ kind: 'item', id: `snooze-${x.id}`, label: x.label, onSelect: () => snooze(x.id) } satisfies MenuEntry)) });
  }
  // One row: time choices, then cost choices (dimmed with the reason when the CLI reports no cost), then Clear.
  if (ops.expectTime && ops.expectCost && ops.clearExpect) {
    const { expectTime, expectCost, clearExpect } = ops;
    const noCost = f.reportsCost === false;
    const entries: MenuEntry[] = [
      ...OBSERVER.expect.minutes.map((m): MenuEntry => ({ kind: 'item', id: `expect-${m}`, label: OBSERVER.copy.expectTime(m), onSelect: () => expectTime(m) })),
      { kind: 'separator', id: 'expect-sep' },
      ...OBSERVER.expect.usd.map((u): MenuEntry => ({ kind: 'item', id: `expect-usd-${u}`, label: OBSERVER.copy.expectCost(u), disabled: noCost, ...(noCost ? { description: OBSERVER.copy.overCostUnknown } : {}), onSelect: () => expectCost(u) })),
      ...(f.expecting ? [{ kind: 'separator', id: 'expect-sep2' } satisfies MenuEntry, { kind: 'item', id: 'expect-clear', label: OBSERVER.copy.expectClear, onSelect: clearExpect } satisfies MenuEntry] : []),
    ];
    add('expect', () => expectTime(OBSERVER.expect.minutes[1]!), { submenu: entries });
  }
}

/** Every chat action after the lifecycle rows (the same with Simpler layout on or off). */
function addTail(f: ChatFacts, ops: ChatActionOps, add: Add): void {
  // Fork is Claude-only (the host forks Claude history); ticket 473: other CLIs keep the row, dimmed with the reason.
  const fork = f.cli === null ? { reason: CLI_FEATURES.unavailable } : featureState(f.cli, 'fork');
  const forkReason = 'reason' in fork ? fork.reason : !f.started ? R.nothingToFork : undefined;
  add('fork', ops.fork, { disabled: forkReason !== undefined, ...(forkReason ? { reason: forkReason } : { hint: 'Copy into a new chat' }) });
  // ticket 460 A3: hand the chat to another CLI, behind Labs ▸ Chat memory record. Any CLI with something said or started.
  if (ops.forkTo && f.forkToCli) {
    const ready = f.started || f.hasMessages;
    add('forkTo', ops.forkTo, { disabled: !ready, ...(ready ? {} : { reason: R.forkToCliOnly }) });
  }
  // Retry and Rewind work on the transcript in front; a chat in its own window has no transcript here.
  const where = !f.inFront ? R.notInFront : f.poppedViewId !== null && !f.inViewWindow ? R.inOwnWindow : undefined;
  const retryReason = where ?? (f.working ? R.turnRunning : f.lastPromptId === null ? R.nothingToRetry : undefined);
  add('retry', () => { if (f.lastPromptId) ops.retry(f.lastPromptId); }, { disabled: retryReason !== undefined, ...(retryReason ? { reason: retryReason } : {}) });
  const rewindReason = where ?? (!f.hasMessages ? R.nothingToRewind : undefined);
  add('rewind', ops.rewind, { disabled: rewindReason !== undefined, ...(rewindReason ? { reason: rewindReason } : {}) });
  // ticket 232: frees this chat's memory and keeps it in the list; a busy chat asks first.
  add('stop', ops.stop, { disabled: !f.live, ...(f.live ? {} : { reason: CHAT_STOP.copy.menuAlready }) });
  add('archive', ops.archive);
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
  if (ops.openColumn) add('openColumn', ops.openColumn);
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
      ...(a.disabled ? { disabled: true } : {}), ...(a.destructive ? { destructive: true } : {}), ...(a.description ? { description: a.description } : {}),
      ...(submenu ? { submenu } : {}), onSelect: submenu ? () => undefined : a.run,
    }];
  });
}
