import { answerFromBox, fitsAnswer, useBoxAnswers, useOfferWords } from '../chat/boxWords';
import { LiveAboveBox } from '../chat/LiveStatusLine';
import { EngineLine } from '../app/EngineLine';
import { useEngine } from '../app/engine';
import { useStoppedChat } from '../chat/stoppedAsk';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { AgentStateLine, AllAgentsOffLine, agentLineShown, everyAgentOff } from '../chat/AgentStateLine';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useMasterHere } from '../master/useMaster';
import { COORDINATOR_DRAFT_KEY } from '../master/masterId';
import { SEND_HOLD, NEXT_STEPS, CHAT_SYNC, CLAUDE_CLI, CLI_READINESS, COMPOSER, CONTEXT_REVIEW, CURSOR_CLI, cursorBuildIsOld, cursorVersionFromHint, FOLDER_DROP, INTERRUPT, GEMINI_CLI, GROK_CLI, GROK_ERRORS, KIMI_CLI, OPENCODE_CLI, LAYOUT, LIMIT_REACHED, MENU_DANGER, STOPPED_ASK, QUOTE, RENDERER, REWIND, SENDING, SEND_MENU, sendingCopyFor, DRAFT_EDIT, SHELL_MODE, VIM_COMPOSER, permissionModeInfo, shortcutInfo, keysFor, mayNameAChat, stripChatRef, WORDS, SEND_LATENCY, SEND_MODE, isSendingKind } from '#config';
import { QUESTION_STEPS } from '@idx/protocol/config-approval-card';
import { HighRiskArrivals } from '../approval/HighRiskArrivals';
import { RequestDockSlot } from '../chat/questionDock';
import { SlotChat, SlotItem, SlotLines } from '../chat/slot/Slot';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { StartFailure } from '../startfailure/StartFailure';
import { armLimitReminder, useChatLimit, whenText } from '../accounts/limit';
import { SpendBanner } from '../accounts/SpendBanner';
import { formatShortcut } from '../lib/format';
import { isContextMenuKey } from '../lib/dom';
import { foldersOf, readDrop } from '../lib/dropModel';
import { ArrowUp, Compass, Play, Square, SquareTerminal, Zap } from 'lucide-react';
import { CORRECT_COURSE, composeBrief, correctionPlan } from '@idx/protocol/config-correct-course';
import { openCompare } from '../compare/CompareDialog';
import { useLab } from '../store/labs';
import { ContextReviewAboveSend } from '../chat/ContextReviewCard';
import { useCliReadiness } from '../home/cliReadinessStore';
import { type FormEvent, type KeyboardEvent, lazy, memo, type ReactNode, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useReadingWidth } from '../lib/readingWidth';
import type { SendMode } from '../store/actions';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { askAside, closeAside } from '../aside/ask';
import { useAside } from '../aside/store';
import { ClaudeSetupNotice } from '../claude/ClaudeSetupNotice';
import { GeminiSetupNotice } from '../gemini/GeminiSetupNotice';
import { GrokSetupNotice } from '../grok/GrokSetupNotice';
import { CursorSetupNotice } from '../cursor/CursorSetupNotice';
import { OtherSetupNotice } from './OtherSetupNotice';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, DropdownMenu, type MenuEntry, IconButton, jumpActive, type ListboxOption, moveActive, optionDomId, Tooltip, Truncate, Loader } from '../ui';
import { isQuickChat } from '../store/selectors';
import { noteUnsent, SEND_NEXT_EVENT } from '../work/review';
import { useChatFocused, useChatScope, useChatSessionId } from '../store/chatScope';
import { preload } from '../host/preload';
import { hitShortcut, useShortcuts } from '../keys/shortcuts';
import { toast } from '../ui';
import { loadAttachments, saveAttachments, type TextAttachment, useAttachments } from './attachments';
import { useBranchBadge } from '../chat/branchBadge';
import { useHeldSend } from './useHeldSend';
import { draftMemory, type SavedAttachment, type SavedDraft } from '../store/restoreMemory';
import { HAND_BACK_EVENT, hasRoom, mergeWords, parkWords, type HandBack } from '../attachments/draftInsert';
import { withWords } from '../attachments/draftInsert';
import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { COMPOSER_CLEAR_EVENT, useNewChatText } from '../store/newChatText';
import type { IdxStore } from '../store/store';
import { classifyPaste, composeMessage, spliceText } from './paste';
import { insertQuote } from './quote';
import { AttachmentStrip } from './AttachmentStrip';
import { useComposerResize } from './ComposerResize';
import { COMPOSER_MENU_ID, ComposerMenu } from './ComposerMenu';
import { ComposerPlus } from './ComposerPlus';
import { DraftLimit } from '../accounts/LimitReached';
import { ContextStrip } from './ContextStrip';

import { ModePicker, useAllowedModes } from './Pickers';
import { SwitchTray, switcherScope, useSwitcher } from './switcher/ModelSwitcher';
import { AccountChip } from './switcher/AccountChip';
import { PickerWords } from './pickers/PickerWords';
import { SwitchNote } from './SwitchNote';
import { nextMode } from './modeCycle';
import { HISTORY_SEARCH_ID, HistorySearchList } from './HistorySearchList';
import { searchPrompts } from './historySearch';
import { ContextRing } from './ContextRing';
import { usePrefs, tuned } from '../theme/prefs';
import { useOverlayStore } from '../ui/overlay';
import { useRewind } from '../rewind/rewindStore';
import { SendChoice, type BlockedChoice } from './SendChoice';
import { DictationButton } from './dictation/DictationButton';
import { parseQuestions } from '../chat/toolSteps';
import { useSessionActions } from '../store/sessionActions';
import { queuedCount as countQueued } from './stopState';
import { useRequestStop, useStopNow } from './useRequestStop';
import { useHintFits } from './toolbarFit';
import { caretRows } from './caretRows';
import { applyCompletion, detectTrigger, isTerminalOnly, terminalCommand, unknownCommand, type Trigger } from './trigger';
import type { SlashCommand } from '../host/rpc';
import { HISTORY_IDLE, type HistoryState, historySig, historyStep, keyIntent, mergeHistory, promptHistory } from './logic';
import { ShellFirstUse } from './ShellFirstUse';
import { EditingNote, StashNote } from './DraftNotes';
import { NextStepChips } from './NextStepChips';
import { stashPop, stashPush, useStashed } from './stash';
import { joinTagged, splitTagged, tagChats } from './taggedRefs';
import { useEditor } from '../lib/editor';
import { decodeBox, encodeBox, loadShellSettings, saveShellSettings, useShellSettings } from './shellMode';
import { applyVimKey, freshVim } from './vim';
import { useVimSettings } from './vimSettings';
import { StatusLine } from './StatusLine';
import { railProps } from '../ui/attentionVisual';
import { useChatRoster } from '../agentruns/useRoster';
import { focusAsk, moveFocus, useFocusRequest } from '../ui/focusPolicy';

/** ticket 1884: the chips' parser and marks load only once the box may name a chat. */
const ChatRefChips = lazy(() => import('./ChatRefChips').then((m) => ({ default: m.ChatRefChips })));

// ticket 221 / ticket 665: the button, ⌘. and Esc all ask "Stop this turn?" first (Esc with messages queued sends them instead).
const SEND_KEY = formatShortcut(keysFor('composer.send'));
/**
 * ticket 1177 (C2): the Send / Stop slot is one round 28 box; its two icons crossfade in place (opacity and transform only, `fast`, the
 * incoming one grows from .9; reduced motion cuts, no scale). The family buttons that appear mid-turn just fade in, no travel.
 */
const FAMILY_IN = 'animate-[idx-fade-in_var(--idx-motion-quick)_var(--ease-enter)_backwards] motion-reduce:animate-none';
function SlotIcon({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span aria-hidden className={cn('absolute inset-0 grid place-items-center transition-[opacity,transform] duration-(--idx-motion-quick) ease-(--ease-standard) motion-reduce:scale-100 motion-reduce:transition-none', on ? 'scale-100 opacity-100' : 'scale-90 opacity-0')}>
      {children}
    </span>
  );
}
/** ticket 2003: editor drafts left open in chats that are not in front, by draft key. Coming back picks the file up again. */
const keptEdits = new Map<string, { id: string; path: string; mtime: number }>();
/** ticket 1887: `/btw` alone opens the side question; with words after it, asks them. */
const SIDE_COMMAND = new RegExp(`^/${SIDE_QUESTION.command}(?:\\s+([\\s\\S]*))?$`);
const STOP_TOOLTIP = `${COMPOSER.stop} (${shortcutInfo('turn.stop').keys.map((k) => formatShortcut(k)).join(' or ')})`;

/**
 * Polish A: a chat's draft when the composer shows it: text parked in the store (Settings round trip, a failed send)
 * wins and is taken; else the saved copy (this run or the last).
 */
function takeDraft(store: IdxStore, key: string): SavedDraft | null {
  const parked = store.getState().composerDrafts[key];
  const saved = draftMemory.get(key);
  if (parked !== undefined) {
    store.setState((s) => { const { [key]: _taken, ...rest } = s.composerDrafts; return { composerDrafts: rest }; });
    return { text: parked, attachments: saved?.attachments ?? [] };
  }
  return saved;
}

const draftSig = (d: SavedDraft | null): string => (d && (d.text.trim() !== '' || d.attachments.length > 0) ? JSON.stringify([d.text, d.attachments]) : '');

/**
 * Home and an empty sandbox are a fresh chat. ticket 149: a chat under way is asked, not only told to change code ("Describe
 * the change" read oddly in a sandbox chat about screenshots).
 */
/**
 * ticket 1259 round 2: a saved draft that is only spaces or new lines comes back empty. Restored as it was, it hid the placeholder and
 * made the box two lines tall with nothing in it (seen on a real New chat).
 */
export const blankless = (t: string): string => (t.trim() === '' ? '' : t);

const composerPlaceholder = (emptySandbox: boolean): string => (emptySandbox ? COMPOSER.placeholderNew : COMPOSER.placeholder);

/**
 * `onLeave` (Home): ↓ with the caret at the end, or ↑ at the start, hands the keyboard to the list below;
 * it returns false when there is nothing to move to, and the key does what it normally does.
 */
/**
 * ticket 1259: the composer holds the draft text, so it renders on every keystroke. These parts read the store themselves and
 * take only plain props, so they skip that render (measured: about 62 component renders per key before, live harness).
 */
const HighRiskArrivalsMemo = memo(HighRiskArrivals);
const SpendBannerMemo = memo(SpendBanner);
const ContextRingMemo = memo(ContextRing);
const AccountChipMemo = memo(AccountChip);
const ContextStripMemo = memo(ContextStrip);
const ModePickerMemo = memo(ModePicker);
const SwitchTrayMemo = memo(SwitchTray);
const ComposerPlusMemo = memo(ComposerPlus);

export const Composer = memo(function Composer({ onLeave }: { onLeave?: (dir: 'first' | 'last') => boolean } = {}) {
  const masterHere = useMasterHere(); // ticket 1587: the master chat's box says what it is for
  const actions = useActions();
  // ticket 1602: the Home box is this same composer in draft mode; its target is the all-projects coordinator, so it knows no project in front.
  const coordinator = useChatScope()?.coordinator === true;
  const frontProjectId = useIdx((s) => s.activeProjectId);
  const projectId = coordinator ? null : frontProjectId;
  const sessionId = useChatSessionId();
  // ticket 217: with chat columns every column has a composer; the store-wide nudges (focus, insert, attach) are for the focused one.
  const focused = useChatFocused();
  const scope = useChatScope();
  const inColumn = scope !== null;
  // ticket 2035: beside the Inbox list the keyboard goes back to the list, whose keys walk on; the box takes it only when it is pressed.
  const listKeys = scope?.reader === true;
  const slotChat = useContext(SlotChat);
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  // ticket 78: the chat's (or the draft's) account, for the calm usage warning above the composer.
  // ticket 314: a reached plan limit: sending stays allowed, the box says so quietly.
  const chatLimit = useChatLimit(sessionId ?? null);
  const limitReached = chatLimit.reach !== null;
  const limitHeldFor = useRef<string | null>(null);
  const accountId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId : null) ?? s.draft.profileId ?? null);
  // Ticket 1387: a chat on an agent that is switched off or not installed shows one plain line, never the start error.
  const allOff = useIdx((s) => everyAgentOff(s.profiles));
  const agentGone = useIdx((s) => agentLineShown(accountId ? s.profiles.find((p) => p.id === accountId) : undefined));
  /** ticket 199: the first approval or question waiting on this chat (typing is still allowed: see SendChoice). */
  const waitingCard = useIdx((s) => (sessionId ? s.permissions[sessionId]?.[0] : undefined));
  const pending = waitingCard !== undefined;
  const stoppedCard = useStoppedChat(sessionId ?? '').stopped;
  /** ticket 2032: the words in the box are the open question's answer: Return gives it. `own` = the person picked "Other" on the card, so a leading / or ! is only text. */
  const boxAnswer = useBoxAnswers(sessionId);
  const answering = boxAnswer !== undefined && boxAnswer.after !== true;
  const ownAnswer = answering && boxAnswer.own;
  const kind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  // ticket 1407: with a QUESTION waiting in a chat whose CLI can skip a card (SENDING.blocked.skipClis), Enter Enter skips it and sends now.
  const canSkip = SENDING.blocked.skipClis.includes(kind ?? '');
  const enterSkips = canSkip && waitingCard !== undefined && (waitingCard.isQuestion === true || waitingCard.tool === 'AskUserQuestion');
  /** ticket 77: the chat continues in a terminal tab: one writer at a time, so the composer waits for Return to chat. */
  const handedOff = useIdx((s) => (sessionId ? s.sessions[sessionId]?.handoff !== undefined : false));
  const [returning, setReturning] = useState(false);
  const leaveTerminal = useOpenInTerminalConfirm();
  const blocked = handedOff;
  const engineDown = useEngine((s) => s.down !== null);
  // Length and history signature stay put while a reply streams, so the box does not re-render on every token.
  const messageCount = useIdx((s) => (sessionId ? s.messages[sessionId]?.length ?? 0 : 0));
  const promptSig = useIdx((s) => historySig(sessionId ? s.messages[sessionId] : undefined));
  const idxStoreForDraft = useIdxStore();
  // Ticket 350: Up walks the project's prompts across all its chats (the CLI keeps one history per project), this chat's last.
  const client = useClient();
  const [projectPrompts, setProjectPrompts] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!projectId) { setProjectPrompts([]); return; }
    let live = true;
    client.call('prompt.history', { projectId, limit: tuned('promptHistory') }).then((r) => { if (live) setProjectPrompts(r ?? []); }, () => undefined);
    return () => { live = false; };
  }, [client, projectId, sessionId]);
  /** Ticket 351: text cleared with Esc Esc or Ctrl+C (oldest first). The CLI saves it to history so Up brings it back. */
  const [cleared, setCleared] = useState<readonly string[]>([]);
  // ticket 1183 (UX-37): Esc Esc clears the draft; for a few seconds one line says Up brings it back.
  const [clearedNote, setClearedNote] = useState(false);
  useEffect(() => {
    if (!clearedNote) return;
    const t = window.setTimeout(() => setClearedNote(false), COMPOSER.draftCleared.ms);
    return () => window.clearTimeout(t);
  }, [clearedNote]);
  const prompts = useMemo(() => {
    const messages = sessionId ? idxStoreForDraft.getState().messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES;
    return mergeHistory(projectPrompts, [...promptHistory(messages, tuned('promptHistory')), ...cleared], tuned('promptHistory'));
    // promptSig is the value of the user/`!` lines; assistant tokens do not change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPrompts, promptSig, cleared, sessionId, idxStoreForDraft]);
  // Ticket 351: Shift+Tab cycles the permission mode (what the chip shows).
  const mode = useIdx((s) => (sessionId ? s.sessions[sessionId]?.permissionMode : null) ?? s.draft.mode);
  const allowedModes = useAllowedModes();
  const [modeNote, setModeNote] = useState('');
  /** Ticket 352: Ctrl+R history search: the box holds the query; `draft` is what was typed before, restored by Esc. */
  const [search, setSearch] = useState<{ draft: string; active: number } | null>(null);
  const emptySandbox = useIdx((s) => (s.activeProjectId ? isQuickChat(s.projects[s.activeProjectId]) : true)) && messageCount === 0;
  const focusNonce = useIdx((s) => s.composerFocus);
  const startingChat = useIdx((s) => s.startingChat);
  // Polish A: the draft belongs to the chat in front (else the project, '' = Home), and survives switching and relaunch.
  const key = sessionId ?? (coordinator ? COORDINATOR_DRAFT_KEY : projectId) ?? '';
  const draftKey = useRef(key);
  const initial = useRef<SavedDraft | null>(null);
  /** ticket 1969: per key, the draft as this box last read or wrote it. Two windows share a New chat draft: an unchanged box never writes over the other's words. */
  const onDisk = useRef(new Map<string, string>());
  const seeded = useRef(false);
  // Read once: a box that began empty must not go on taking parked words during later renders, where nothing shows them.
  if (!seeded.current) {
    seeded.current = true;
    onDisk.current.set(key, draftSig(draftMemory.get(key)));
    initial.current = takeDraft(idxStoreForDraft, key);
  }
  // `leaving`: words still on screen are compared with what is saved, not with what this box last wrote (another window may have cleared
  // or replaced it). Its newer words go to this place's stash. An unchanged draft is not rewritten, so its age stays.
  const writeDraft = useCallback((at: string, d: SavedDraft, now = false, leaving = false) => {
    const sig = draftSig(d);
    const seen = onDisk.current.get(at) ?? '';
    const there = leaving && sig ? draftMemory.get(at) : null;
    const known = leaving && sig ? draftSig(there) : seen;
    if (known === sig) { onDisk.current.set(at, sig); if (now) draftMemory.flush(); return; }
    if (there && known !== seen) stashPush(at, there);
    onDisk.current.set(at, sig);
    draftMemory.set(at, d, now);
  }, []);
  // ticket 357: a draft saved in shell mode starts with `!` (see shellMode.ts); the box shows the command without it.
  const [shell, setShell] = useState(() => decodeBox(initial.current?.text ?? '').shell);
  /** ticket 2023: while the service is silent only a message in an open chat can be sent (it waits); a new chat, shell mode and the coordinator cannot. */
  const cannotWait = engineDown && (!sessionId || shell || coordinator);
  // ticket 1884: `text` is the whole draft; a tagged chat's link sits at its end and the box shows only what is before it (`shown`).
  const tag = useCallback((t: string) => tagChats(t, (id) => idxStoreForDraft.getState().sessions[id]?.title), [idxStoreForDraft]);
  const [text, setDraft] = useState(() => tag(blankless(decodeBox(initial.current?.text ?? '').text)));
  const textRef = useRef(text);
  /** Replaces the whole draft. */
  const setText = useCallback((next: string | ((now: string) => string)) => setDraft((now) => tag(typeof next === 'function' ? next(now) : next)), [tag]);
  /** Changes what is in the box; tagged chats stay. `typed`: keystrokes are left as they are until the draft is next replaced. */
  const editText = useCallback((next: string | ((shown: string) => string), typed = false) => {
    const now = splitTagged(textRef.current);
    const whole = joinTagged(typeof next === 'function' ? next(now.shown) : next, now.tags);
    textRef.current = typed ? whole : tag(whole);
    setDraft(textRef.current);
  }, [tag]);
  const shown = splitTagged(text).shown;
  /** ticket 1436: the text whose send was held once because the CLI is not set up (a second Enter sends it). */
  const heldFor = useRef<string | null>(null);
  textRef.current = text;
  const tryWays = useCallback(() => { if (projectId) openCompare(projectId, textRef.current); }, [projectId]);
  const shellRef = useRef(shell);
  shellRef.current = shell;
  const searchHits = useMemo(() => (search ? searchPrompts(prompts, text) : []), [search, prompts, text]);
  const searchRef = useRef(search);
  searchRef.current = search;
  /** ticket 1969: what the box's draft is. While history search is open the box holds the query and the draft waits in `search`. */
  const boxDraft = useCallback(() => searchRef.current?.draft ?? encodeBox(shellRef.current, textRef.current), []);
  /** Closes history search and puts the draft back (leaving the chat, or words arriving for it). */
  const endSearch = useCallback(() => {
    const open = searchRef.current;
    if (!open) return;
    searchRef.current = null;
    setSearch(null);
    const back = decodeBox(open.draft);
    shellRef.current = back.shell;
    textRef.current = tag(back.text);
    setShell(back.shell);
    setText(back.text);
  }, [tag, setText]);
  /** ticket 46: Claude Code was not found for this place's last send (kept in the store: it outlives an unmount). */
  const claudeNotice = useIdx((s) => (s.claudeNotice && s.claudeNotice.key === (projectId ?? '') ? s.claudeNotice : null));
  /** Polish A: a calm heads-up, never a block: another chat in this folder is working at the same time. */
  /** The session stopped (status error): its reason, which used to exist only in the database. */
  const stoppedReason = useIdx((s) => (sessionId && s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? null : null));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [hist, setHist] = useState<HistoryState>(HISTORY_IDLE);
  const box = useRef<HTMLTextAreaElement>(null);
  const working = status === 'working';
  // ticket 199: a chat waiting on an approval or a question is mid-turn too: what is typed is held for the agent, never lost.
  const midTurn = working || pending;
  // ticket 401: the CLI's predicted next messages (Labs ▸ Next-step chips); shown only for an idle chat with an empty box.
  const nextStepsLab = useLab(NEXT_STEPS.labId);
  const stepsRaw = useIdx((s) => (sessionId ? s.nextSteps[sessionId] : undefined));
  const steps = sessionId && stepsRaw && !midTurn && !shell && text === '' && nextStepsLab.allows({ projectId }) ? stepsRaw.slice(0, NEXT_STEPS.maxChips) : [];
  const nextStepChips = () => <NextStepChips steps={steps} onPick={takeStep} onHide={() => { idxStore.setState((s) => ({ nextSteps: Object.fromEntries(Object.entries(s.nextSteps).filter(([k]) => k !== sessionId)) })); focusBox(); }} />;
  // ticket 909: a suggestion put in the box is unread text. The first Enter on it, unedited, only shows a note; the second sends.
  const [suggested, setSuggested] = useState<{ text: string; held: boolean } | null>(null);
  const takeStep = (t: string): void => { setText(t); textRef.current = t; setSuggested({ text: t, held: false }); focusBox(); };
  // ticket 458: Gemini, Grok and Cursor all take no message while a turn runs: the message is held and sent when the turn ends.
  const grokChat = kind === 'grok';
  const cursorChat = kind === 'cursor';
  const kimiChat = kind === 'kimi'; // a second prompt is held until the turn ends (not captured on kimi 0.20.1, so the cautious value)
  const opencodeChat = kind === 'opencode'; // a second prompt is held until the turn ends (one sent during a turn was not captured on opencode 2.2.5, so the cautious value)
  const geminiChat = kind === 'gemini' || grokChat || cursorChat || kimiChat || opencodeChat;
  // ticket 505: every per-CLI sentence from one table keyed by the chat's CLI (the name is never typed into a sentence).
  const words = sendingCopyFor(kind);
  const sendingKind = kind !== undefined && isSendingKind(kind) ? kind : 'claude';
  /** ticket 2003: the words Redirect was pressed on once. The box says what it stops; the same key again does it. */
  const [redirectArmed, setRedirectArmed] = useState<string | null>(null);
  useEffect(() => { setRedirectArmed(null); }, [sessionId, working]);
  /** ticket 199: set while a message typed during a waiting card asks what to do (the text stays in the box). */
  const [choice, setChoice] = useState<'queue' | 'now' | null>(null);
  // The bar is about the card it opened over: another card, or none, closes it.
  useEffect(() => { setChoice(null); }, [waitingCard?.id]);
  // The card was answered and the keyboard was on it: it comes back to the message box (never to <body>).
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && (document.activeElement === document.body || document.activeElement === null) && focused && !listKeys) box.current?.focus({ preventScroll: true });
    wasPending.current = pending;
  }, [pending, focused, listKeys]);
  // ticket 221: this chat's "Stop this turn?" confirm (it belongs to the column whose chat is running).
  const queuedCount = useIdx((s) => (sessionId ? countQueued(s.messages[sessionId] ?? EMPTY_MESSAGES, s.sessions[sessionId]?.kind) : 0));
  const requestStop = useRequestStop();
  const sessionActions = useSessionActions();
  const askStop = useStopNow();
  const stopping = useIdx((s) => (sessionId ? s.stopping[sessionId] !== undefined : false));
  const focusBox = useCallback(() => { box.current?.focus({ preventScroll: true }); }, []);
  const hintRow = useRef<HTMLDivElement>(null);
  // v5: the message options are the one row inside the box.
  const toolbar = hintRow;
  const hintFits = useHintFits(hintRow);
  const modelChip = useRef<HTMLButtonElement>(null);
  const compact = useNarrowerThan(hintRow, LAYOUT.composerCompactMaxWidth);
  // A helper that needs the person keeps its line here; everything else that runs is the thread's one live line.
  const { entries: rosterEntries } = useChatRoster(sessionId ?? '');
  // ticket 1953: a helper of this chat asks on the card in the slot; the helper line is only for one whose request is not drawn here.
  const helperUnshown = useIdx((s) => rosterEntries.some((e) => e.state === 'needs' && e.kind === 'worker' && !(masterHere.master && (s.permissions[e.key]?.length ?? 0) > 0)));
  const readingWidth = useReadingWidth();
  // Only a NEW nudge (or this composer mounting after one) takes the caret: a column becoming the focused one because a menu
  // or the pointer went into it must not pull the caret out of that menu.
  useFocusRequest(focusNonce, focused, () => box.current?.focus());
  // Files ▸ Mention in chat: append once, then clear so a remounted composer never re-applies it.
  const insert = useIdx((s) => s.composerInsert);
  const idxStore = useIdxStore();
  useEffect(() => {
    if (!insert || !focused) return;
    endSearch();
    // A command only works at the start: it goes in front of what is typed, once.
    editText((t) => insert.command ? (t.startsWith(insert.text) ? t : `${insert.text}${t}`) : `${t}${t && !/\s$/.test(t) ? ' ' : ''}${insert.text} `);
    idxStore.setState({ composerInsert: null });
  }, [insert, focused, idxStore, editText, endSearch]);

  // ticket 1925: a file that finishes after the box moved on goes to its own draft (and to that chat's box, when one is showing it).
  const att = useAttachments({
    key: () => draftKey.current,
    elsewhere: (at, ready) => {
      const saved = draftMemory.get(at);
      const added = saveAttachments(ready);
      draftMemory.set(at, { text: saved?.text ?? '', attachments: [...(saved?.attachments ?? []), ...added] }, true);
      window.dispatchEvent(new CustomEvent(ATTACH_MOVE.draftEvent, { detail: { key: at, attachments: added } }));
    },
  });
  const attachmentRefs = att.refs;
  const resetAttachments = att.reset;
  const attItemsRef = att.itemsRef;
  // Restored attachments of the first chat (relaunch).
  useLayoutEffect(() => {
    const saved = initial.current?.attachments;
    if (saved && saved.length > 0) resetAttachments(loadAttachments(saved));
  }, [resetAttachments]);
  /** ticket 1917: the `draftBecame` marker this box already saw: each one is honoured once, at the switch it was made for. */
  const seenBecame = useRef(idxStoreForDraft.getState().draftBecame);
  /** ticket 1969: set by a switch, so the effect below skips the one pass that still holds the previous chat's text. */
  const switching = useRef(false);
  // Switching chats: park this chat's text and attachments, bring the next chat's back (before paint: no flash).
  useLayoutEffect(() => {
    const prev = draftKey.current;
    if (prev === key) return;
    // ticket 1182: the draft just became this chat (its first send created it): what was typed since stays in the box, and the draft is left empty.
    const became = idxStoreForDraft.getState().draftBecame;
    const fresh = became !== seenBecame.current;
    seenBecame.current = became;
    if (fresh && became && became.from === prev && became.to === key) {
      draftKey.current = key;
      draftMemory.set(prev, { text: '', attachments: [] }, true);
      onDisk.current.set(key, draftSig(draftMemory.get(key)));
      return;
    }
    writeDraft(prev, { text: boxDraft(), attachments: saveAttachments(attItemsRef.current) }, true, true);
    searchRef.current = null;
    setSearch(null);
    switching.current = true;
    draftKey.current = key;
    onDisk.current.set(key, draftSig(draftMemory.get(key)));
    const next = takeDraft(idxStoreForDraft, key);
    const box = decodeBox(next?.text ?? '');
    setText(blankless(box.text));
    setShell(box.shell);
    textRef.current = tag(blankless(box.text));
    shellRef.current = box.shell;
    resetAttachments(next ? loadAttachments(next.attachments) : []);
    setTrigger(null);
    setHist(HISTORY_IDLE);
  }, [key, idxStoreForDraft, resetAttachments, attItemsRef, setText, tag, writeDraft, boxDraft]);
  /** Where the box's words belong. A place change or first send moves them; a box that leaves before it follows must not write them back. */
  const leavingKey = useCallback(() => {
    const became = idxStoreForDraft.getState().draftBecame;
    return became && became !== seenBecame.current && became.from === draftKey.current ? became.to : draftKey.current;
  }, [idxStoreForDraft]);
  // Every change is written (debounced) so a relaunch, even a crash, finds it; unmount writes at once.
  useEffect(() => {
    if (switching.current) { switching.current = false; return; }
    if (draftKey.current !== key) return;
    writeDraft(key, { text: search ? search.draft : encodeBox(shell, text), attachments: saveAttachments(att.items) });
  }, [key, text, shell, att.items, search, writeDraft]);
  // ticket 705 O2: a draft's text (not a chat's) feeds the New chat suggestions under the box.
  useEffect(() => {
    if (sessionId || !focused) return;
    useNewChatText.setState({ key, text: shell ? '' : text, attachments: att.items.length });
  }, [sessionId, focused, key, text, shell, att.items.length]);
  useEffect(() => () => { if (useNewChatText.getState().key === key) useNewChatText.setState({ key: null, text: '', attachments: 0 }); }, [key]);
  // ticket 705 O2: a suggestion chip took the text to another chat: this draft's box empties (attachments stay).
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== draftKey.current || sessionId) return;
      setText(''); textRef.current = '';
      writeDraft(draftKey.current, { text: '', attachments: saveAttachments(attItemsRef.current) }, true);
    };
    window.addEventListener(COMPOSER_CLEAR_EVENT, on);
    return () => window.removeEventListener(COMPOSER_CLEAR_EVENT, on);
  }, [sessionId, attItemsRef, writeDraft]);
  // ticket 1764: files sent here from another chat (or by a CLI) arrive for this key: the chips appear in this box at once.
  const addAttachments = att.add;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; attachments: SavedAttachment[]; text?: string }>).detail;
      if (d.key !== draftKey.current) return;
      addAttachments(loadAttachments(d.attachments));
      const words = d.text; // ticket 1962: asked from a popped-out window
      if (words) { endSearch(); editText((t) => withWords(t, words)); }
    };
    window.addEventListener(ATTACH_MOVE.draftEvent, on);
    return () => window.removeEventListener(ATTACH_MOVE.draftEvent, on);
  }, [addAttachments, editText, endSearch]);
  useEffect(() => () => {
    const k = leavingKey();
    const value = boxDraft();
    writeDraft(k, { text: value, attachments: saveAttachments(attItemsRef.current) }, true, true);
    // Kept in the store too: a send that fails after the composer went away parks its prompt there (ticket 46).
    idxStoreForDraft.setState((s) => {
      const { [k]: _old, ...rest } = s.composerDrafts;
      return { composerDrafts: value.trim() ? { ...rest, [k]: value } : rest };
    });
  }, [idxStoreForDraft, attItemsRef, writeDraft, boxDraft, leavingKey]);

  // Quit, reload or closing the window is leaving too.
  useEffect(() => {
    const on = () => writeDraft(leavingKey(), { text: boxDraft(), attachments: saveAttachments(attItemsRef.current) }, true, true);
    window.addEventListener('pagehide', on);
    return () => window.removeEventListener('pagehide', on);
  }, [writeDraft, boxDraft, attItemsRef, leavingKey]);

  // ticket 1917: text parked for this box while it is on screen (a send from a box that is gone failed) appears at once.
  const parked = useIdx((s) => s.composerDrafts[key]);
  useEffect(() => {
    const now = idxStore.getState().composerDrafts[key];
    if (now === undefined || draftKey.current !== key) return;
    idxStore.setState((s) => { const { [key]: _taken, ...rest } = s.composerDrafts; return { composerDrafts: rest }; });
    const back = decodeBox(now);
    endSearch();
    if (!textRef.current.trim()) setShell(back.shell);
    setText((typed) => (!typed.trim() ? blankless(back.text) : typed.includes(back.text) ? typed : `${back.text}\n${typed}`));
  }, [parked, key, idxStore, setText, endSearch]);

  // ticket 1879: a quote from a reply goes above the caret's line; what is typed stays.
  const quoted = useIdx((s) => s.composerQuote);
  useEffect(() => {
    if (!quoted || quoted.key !== draftKey.current) return;
    idxStore.setState({ composerQuote: null });
    const searching = searchRef.current !== null;
    endSearch();
    if (shellRef.current) { toast({ title: QUOTE.shellMode, tone: 'warning' }); return; }
    const next = insertQuote(quoted.text, splitTagged(textRef.current).shown, (searching ? null : box.current?.selectionStart) ?? splitTagged(textRef.current).shown.length);
    editText(splitTagged(next.text).shown);
    requestAnimationFrame(() => { moveFocus(box.current); box.current?.setSelectionRange(next.caret, next.caret); });
  }, [quoted, idxStore, editText, endSearch]);

  // ticket 63: a queued message taken back to edit lands in its chat's composer, before anything typed since.
  const put = useIdx((s) => s.composerPut);
  const addPastedText = att.addText;
  useEffect(() => {
    if (!put) return;
    // ticket 217: in a column only the composer that owns the key takes it (the others leave it for that composer).
    if (inColumn && put.key !== draftKey.current) return;
    idxStore.setState({ composerPut: null });
    // ticket 199: a message handed back by the host is already saved with that chat's draft: never added twice.
    if (put.key === draftKey.current) {
      endSearch();
      // ticket 1606: an Edit adds after what is typed (a blank line between) and is never dropped as a duplicate.
      setText((now) => mergeWords(now, put.text, put.after));
      for (const p of put.pasted ?? []) addPastedText(p);
      return;
    }
    // Another chat is in front (or this one is not shown): kept for that chat's composer, and written now so a restart keeps it.
    // Parked drafts hold text only: a long paste goes back in its sent form there (it becomes a chip when that chat's box opens).
    parkWords(idxStore, put.key, put.pasted?.length ? composeMessage(put.text, put.pasted.map((t) => ({ text: t }))) : put.text, put.after);
  }, [put, inColumn, idxStore, addPastedText, endSearch, setText]);
  // ticket 1969: a sent message's words and files handed back to this box (Retry, Edit, a failed send) arrive together.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<HandBack>).detail;
      if (d.taken || d.key !== draftKey.current) return;
      d.taken = true;
      if (!hasRoom(saveAttachments(attItemsRef.current), d.attachments, d.pasted.length)) { d.full = true; return; }
      endSearch();
      const next = mergeWords(textRef.current, d.text, d.after);
      textRef.current = tag(next);
      setText(next);
      for (const p of d.pasted) addPastedText(p);
      addAttachments(loadAttachments(d.attachments));
      writeDraft(d.key, { text: encodeBox(shellRef.current, textRef.current), attachments: saveAttachments(attItemsRef.current) }, true);
    };
    window.addEventListener(HAND_BACK_EVENT, on);
    return () => window.removeEventListener(HAND_BACK_EVENT, on);
  }, [endSearch, tag, setText, addPastedText, addAttachments, writeDraft, attItemsRef]);
  // Browser ▸ Attach page screenshot: add once, then clear (same contract as composerInsert).
  const attach = useIdx((s) => s.composerAttach);
  const addPaths = att.addPaths;
  useEffect(() => {
    if (!attach || !focused) return;
    idxStore.setState({ composerAttach: null });
    endSearch();
    if (attach.paths.length > 0 || attach.skipped) void addPaths(attach.paths, attach.skipped ?? 0);
  }, [attach, focused, addPaths, idxStore, endSearch]);
  const clearAttachments = att.clear;
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (dragTimer.current) clearTimeout(dragTimer.current); }, []);
  // ticket 1857: the overlay never outlives a drag: dragend, drop or leaving the window anywhere clears it.
  useEffect(() => {
    const off = () => setDragging(false);
    window.addEventListener('dragend', off); window.addEventListener('drop', off);
    return () => { window.removeEventListener('dragend', off); window.removeEventListener('drop', off); };
  }, []);
  const sizing = useComposerResize();
  useShortcuts({
    'composer.pasteScreenshot': () => {
      const from = att.origin();
      void att.track(preload().pasteLastScreenshot(), from).then((path) => {
        if (path) void att.addPaths([path], 0, from);
        else toast({ title: 'No recent screenshot found', tone: 'warning' });
      });
    },
  }, focused);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const menuKind = useIdx((s) => (sessionId ? undefined : s.profiles.find((p) => p.id === s.draft.profileId)?.provider));
  const [menuOptions, setMenuOptions] = useState<ListboxOption[]>([]);
  const [activeOpt, setActiveOpt] = useState<string | null>(null);
  // ticket 2003: @ with no project opens and says why, instead of doing nothing.
  const menuOpen = trigger !== null && !(ownAnswer && trigger.kind === '/');
  // ticket 2003: the hint on an empty New chat names only what works there.
  const [hasCommands, setHasCommands] = useState(false);
  useEffect(() => {
    setHasCommands(false);
    if (sessionId) return;
    let live = true;
    client.call('session.commands', { ...(projectId ? { projectId } : {}), ...(menuKind && menuKind !== 'claude' ? { kind: menuKind } : {}) }).then((list) => { if (live) setHasCommands((list?.length ?? 0) > 0); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, projectId, menuKind]);
  const boxHint = [projectId ? COMPOSER.hintFiles : null, hasCommands ? COMPOSER.hintCommands : null].filter(Boolean).join(' · ');
  // Terminal-only names the host flagged for this session (sending one alone opens a terminal).
  const terminalNames = useRef<ReadonlySet<string>>(new Set());
  const commandNames = useRef<readonly string[]>([]);
  const commandList = useRef<readonly SlashCommand[]>([]);
  const heldTypo = useRef<string | null>(null);
  const [unknownCmd, setUnknownCmd] = useState<{ typed: string; suggestion: string } | null>(null);
  const onCommands = useCallback((list: readonly SlashCommand[]) => {
    commandList.current = list;
    commandNames.current = list.map((c) => c.name);
    terminalNames.current = new Set(list.filter(isTerminalOnly).map((c) => c.name));
  }, []);
  // ticket 1925: the names seen belong to the chat or CLI they were listed for.
  useEffect(() => { commandList.current = []; commandNames.current = []; terminalNames.current = new Set(); }, [sessionId, menuKind]);
  const onOptions = useCallback((opts: ListboxOption[]) => {
    setMenuOptions(opts);
    setActiveOpt((cur) => (opts.some((o) => o.id === cur) ? cur : opts[0]?.id ?? null));
  }, []);
  const complete = (insert: string) => {
    if (!trigger) return;
    const r = applyCompletion(shown, trigger, insert);
    editText(r.text);
    setTrigger(insert.endsWith('/') ? detectTrigger(r.text, r.caret) : null);
    requestAnimationFrame(() => box.current?.setSelectionRange(r.caret, r.caret));
  };

  // ---- ticket 357: `!` shell mode (runs on this Mac in the project folder; the agent reads the output with the next message) ----
  const shellOn = useShellSettings((s) => s.enabled);
  const projectEntry = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  // ticket 1925: a chat with its own copy runs there, so `!` names that folder and `@` lists it.
  const chatFolder = useBranchBadge(sessionId)?.folder ?? projectEntry?.path;
  const folderName = chatFolder ? chatFolder.split('/').filter(Boolean).pop() ?? chatFolder : '';
  const [explaining, setExplaining] = useState(false);
  /** The newest `!` command of this chat that is still running: Ctrl+C in shell mode stops it. */
  const runningShell = useIdx((s) => {
    const list = sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES;
    for (let i = list.length - 1; i >= 0; i--) { const p = list[i]!.parts[0]; if (p?.type === 'shell' && p.status === 'running') return list[i]!.id; }
    return null;
  });
  // ticket 1183 (UX-28): in a chat that has not started, Enter in shell mode says why under the box and offers "Send as message".
  const [shellNote, setShellNote] = useState(false);
  const [sendAsMessage, setSendAsMessage] = useState(false);
  useEffect(() => { if (!shell) setShellNote(false); }, [shell]);
  useEffect(() => { if (sendAsMessage && !shell) { setSendAsMessage(false); void submit('send'); } }); // eslint-disable-line react-hooks/exhaustive-deps
  const leaveShell = () => { setShell(false); setExplaining(false); setHist(HISTORY_IDLE); };
  const enterShell = (rest: string) => {
    setShell(true); setText(rest); setTrigger(null); setHist(HISTORY_IDLE);
  };
  // Asked once per window, the first time the mode is on (a draft saved in shell mode counts too).
  useEffect(() => { if (shell && !useShellSettings.getState().loaded) void loadShellSettings(client); }, [shell, client]);
  // The setting arrived (or changed in Settings) as off while the mode is on: the box goes back to a normal message.
  useEffect(() => { if (!shellOn && shell) { setShell(false); setExplaining(false); } }, [shellOn, shell]);
  /** A prompt taken from the history or the search: one that starts with `!` comes back as a command, in shell mode. */
  const putBox = (raw: string) => { const b = shellOn ? decodeBox(raw) : { shell: false, text: raw }; setShell(b.shell); setText(b.text); return b.text; };

  // ---- ticket 358: Ctrl+S stash, Ctrl+G edit in the editor ----
  const stash = useStashed(key);
  const editor = useEditor();
  const [editing, setEditing] = useState<{ id: string; path: string; mtime: number } | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const hasContent = text.trim() !== '' || att.items.length > 0;
  const currentDraft = () => ({ text: encodeBox(shell, text), attachments: saveAttachments(att.items) });
  /** Puts a stashed draft in the box (text, shell mode, attachments). */
  const putDraft = (d: SavedDraft) => {
    const b = shellOn ? decodeBox(d.text) : { shell: false, text: d.text };
    setShell(b.shell); setText(b.text); setTrigger(null); setHist(HISTORY_IDLE);
    resetAttachments(loadAttachments(d.attachments));
    requestAnimationFrame(() => box.current?.setSelectionRange(b.text.length, b.text.length));
  };
  /** Ctrl+S: a draft goes aside and the box clears; on an empty box the newest stash comes back. */
  const stashKey = () => {
    if (hasContent) {
      stashPush(key, currentDraft());
      setText(''); setShell(false); setTrigger(null); setHist(HISTORY_IDLE); clearAttachments();
      return;
    }
    const d = stashPop(key);
    if (d) putDraft(d);
  };
  /** The note's Bring back: what is in the box is stashed in its place, never lost. */
  const restoreStash = () => {
    const d = stashPop(key);
    if (!d) return;
    if (hasContent) stashPush(key, currentDraft());
    putDraft(d);
    focusBox();
  };
  const endEdit = useCallback(async () => {
    const cur = editingRef.current;
    if (!cur) return;
    editingRef.current = null;
    setEditing(null);
    await client.call('draft.editDiscard', { id: cur.id }).catch(() => undefined);
  }, [client]);
  /** Looks for a save: the file's text replaces the box. The first look only learns when the file was written. */
  const readEdit = useCallback(async () => {
    const cur = editingRef.current;
    if (!cur) return;
    const r = await client.call('draft.editRead', { id: cur.id }).catch(() => undefined);
    if (r === undefined || editingRef.current?.id !== cur.id) return;
    if (r === null) { void endEdit(); toast({ title: DRAFT_EDIT.copy.fileGone }); return; }
    if (r.mtimeMs === cur.mtime) return;
    const next = { ...cur, mtime: r.mtimeMs };
    editingRef.current = next;
    setEditing(next);
    const body = r.text.replace(/\r?\n$/, '');
    setText(body); setHist(HISTORY_IDLE); setTrigger(null);
    requestAnimationFrame(() => box.current?.setSelectionRange(body.length, body.length));
  }, [client, endEdit]);
  const finishEdit = async () => { const asked = focusAsk(); await readEdit(); await endEdit(); moveFocus(box.current, asked); };
  /** Ctrl+G: the draft in the editor chosen in Settings. Again while editing = bring that file to the front. */
  const editDraft = async () => {
    const cur = editingRef.current;
    if (cur) { void preload().openInEditor(cur.path, editor.choice); return; }
    const chars = Array.from(text).length; // the host's limit counts characters, not UTF-16 units
    if (chars > DRAFT_EDIT.maxChars) { toast({ title: DRAFT_EDIT.copy.couldNotOpen, description: DRAFT_EDIT.copy.tooLong(chars, DRAFT_EDIT.maxChars), tone: 'warning' }); return; }
    try {
      const f = await client.call('draft.editCreate', { text });
      const next = { id: f.id, path: f.path, mtime: f.mtimeMs };
      editingRef.current = next;
      setEditing(next);
      if (!(await preload().openInEditor(f.path, editor.choice))) {
        void endEdit();
        toast({ title: DRAFT_EDIT.copy.couldNotOpen, description: DRAFT_EDIT.copy.couldNotOpenDetail, tone: 'warning' });
      }
    } catch (e) {
      toast({ title: DRAFT_EDIT.copy.couldNotOpen, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };
  useEffect(() => {
    if (!editing) return;
    const t = window.setInterval(() => { void readEdit(); }, DRAFT_EDIT.pollMs);
    return () => window.clearInterval(t);
  }, [editing?.id, readEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  // ticket 2003: leaving the chat keeps its edit (saves made meanwhile are read on return). The draft that became a chat takes it along.
  useEffect(() => {
    const kept = keptEdits.get(key);
    if (kept) { keptEdits.delete(key); editingRef.current = kept; setEditing(kept); }
    return () => {
      const cur = editingRef.current;
      if (!cur) return;
      const became = idxStoreForDraft.getState().draftBecame;
      keptEdits.set(became?.from === key && became.to === draftKey.current ? became.to : key, cur);
      editingRef.current = null;
      setEditing(null);
    };
  }, [key, idxStoreForDraft]);

  const lastEsc = useRef(0);
  // R2-08: an Esc that closes a menu, popover or dialog is never the first of an Esc Esc. The window sees it before the layer closes (count > 0).
  const layerClosedAt = useRef(0);
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && useOverlayStore.getState().count > 0) layerClosedAt.current = Date.now(); };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
  const layerJustClosed = () => Date.now() - layerClosedAt.current <= REWIND.layerCloseMs;
  // Ticket 359: vim keys. Off until Settings says so. The memory is per composer; the switch is for the whole window.
  const vimOn = useVimSettings((s) => s.enabled);
  const [vimMode, setVimMode] = useState<'insert' | 'normal'>('insert');
  const vimMem = useRef(freshVim());
  useEffect(() => {
    if (vimOn) return;
    vimMem.current = freshVim();
    setVimMode('insert');
  }, [vimOn]);
  // ticket 507: Correct course (Labs, Limited): shown while a turn runs and something is typed. The method is the strongest SAFE one for this
  // CLI (Send now for Claude, the normal mid-turn send for the others); it is never Redirect, which stays the person's own choice.
  const correctLab = useLab(CORRECT_COURSE.labId);
  const correctPlan = correctionPlan(kind);
  // ticket 1579: Send now and Correct course live in a menu on the Send button (right-click, press and hold, context-menu key), not as buttons.
  const sendMenuOn = midTurn && !shell && hasContent && !blocked;
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const holdFired = useRef(false);
  const sendAnchor = useMemo<{ current: HTMLElement | null }>(() => ({ get current() { return hintRow.current?.querySelector<HTMLElement>('[data-actions] [data-send]') ?? null; }, set current(_v: HTMLElement | null) { /* read-only view */ } }), []);
  useEffect(() => { if (!sendMenuOn) setSendMenuOpen(false); }, [sendMenuOn]);
  const clearHold = () => { if (holdTimer.current !== null) { window.clearTimeout(holdTimer.current); holdTimer.current = null; } };
  useEffect(() => clearHold, []);
  const sendNowKey = formatShortcut(shortcutInfo('composer.sendNow').keys[0] ?? '');
  const correctOffered = correctLab.allows({ projectId });
  const sendMenuEntries: MenuEntry[] = [
    { kind: 'item', id: 'send-now', label: SENDING.names.sendNow, description: words.noNow ?? SENDING.explain.sendNow, keys: sendNowKey, icon: Zap, disabled: words.noNow !== undefined, onSelect: () => void submit('now') },
    ...(correctOffered ? [{ kind: 'item' as const, id: 'correct-course', label: CORRECT_COURSE.copy.label, description: correctPlan.ok ? (correctPlan.plan.method === 'now' ? CORRECT_COURSE.copy.menuNow : correctPlan.plan.nextStep ? CORRECT_COURSE.copy.menuStep : CORRECT_COURSE.copy.menuLater) : correctPlan.reason, icon: Compass, disabled: !correctPlan.ok, onSelect: () => { if (correctPlan.ok) void submit(correctPlan.plan.method === 'now' ? 'now' : 'queue', false, true); } }] : []),
  ];
  const holdNames = [...(words.noNow === undefined ? [`${SENDING.names.sendNow} · ${sendNowKey}`] : []), ...(correctOffered ? [CORRECT_COURSE.copy.label] : [])];
  /** ticket 2032: plain words a waiting card can carry with its answer. Files, a shell command, a history search and a slash command stay the box's own; with "Other" picked every typed or pasted word is the answer, and pictures and files stay in the box. */
  const offers = pending && !shell && !search && !handedOff && (ownAnswer ? text.trim() !== '' || att.texts.length > 0 : att.items.length === 0 && att.texts.length === 0 && !text.trim().startsWith('/') && fitsAnswer(text));
  /** A tool request waits, or a question that has its answer: the words go after the answer, and the line under them says so. */
  const saysAfter = offers && waitingCard !== undefined && waitingCard.elicitation === undefined && !stoppedCard && (boxAnswer?.after === true || (waitingCard.tool !== 'ExitPlanMode' && waitingCard.isQuestion !== true && waitingCard.tool !== 'AskUserQuestion'));
  /** The chat behind the card is not running: words that are not its answer start it again as a new message, and the old request closes. With an answer picked the bar asks first: that answer would be dropped. */
  const resumesWith = offers && stoppedCard && !answering && boxAnswer?.after !== true;
  /** While the bar is open Return and the send button do what it marks with ↵, and are named after it (over a request that is what they say already). */
  const barDoes = choice === null || !pending || (saysAfter && !enterSkips) ? null : enterSkips ? { label: SENDING.blocked.dontAnswer, detail: SENDING.blocked.skipCardDetail }
    : stoppedCard ? { label: STOPPED_ASK.copy.send, detail: STOPPED_ASK.copy.sendNote } : { label: SENDING.blocked.sendAnyway, detail: SENDING.blocked.sendAnywayDetail };
  /** The words became the open question's answer (a picture was removed, a pick taken back): Return gives it, so a bar that says otherwise closes. */
  const isAnswer = answering && offers;
  useEffect(() => { if (isAnswer) setChoice(null); }, [isAnswer]);
  const filesStay = isAnswer && ownAnswer && att.items.length > att.texts.length;
  const cardLine = barDoes ? null : filesStay ? WORDS.box.filesStay : saysAfter ? (boxAnswer?.after === true ? WORDS.box.returnAfterPick : WORDS.box.returnAfterAnswer) : resumesWith ? STOPPED_ASK.copy.sendNote : null;
  /** What the send button does with a card waiting, by name. */
  const sendLabel = barDoes ? barDoes.label : isAnswer ? boxAnswer.label : saysAfter ? WORDS.box.sendAfter : resumesWith ? STOPPED_ASK.copy.send : words.sendLabel;
  const sendHoverText = `${sendLabel} (${SEND_KEY})${isAnswer && !barDoes ? '' : ` · ${barDoes ? barDoes.detail : saysAfter ? SENDING.blocked.sendAnywayDetail : resumesWith ? STOPPED_ASK.copy.sendNote : words.sendExplain}`}${holdNames.length > 0 ? ` ${SEND_MENU.copy.holdHint}: ${holdNames.join(', ')}` : ''}`;
  const sendMenuProps = {
    onContextMenu: (e: { preventDefault(): void }) => { if (!sendMenuOn) return; e.preventDefault(); setSendMenuOpen(true); },
    onPointerDown: (e: { button: number }) => {
      holdFired.current = false;
      if (!sendMenuOn || e.button !== 0) return;
      clearHold();
      holdTimer.current = window.setTimeout(() => { holdTimer.current = null; holdFired.current = true; setSendMenuOpen(true); }, SEND_MENU.holdMs);
    },
    onPointerUp: clearHold,
    onPointerLeave: clearHold,
    onPointerCancel: clearHold,
    onKeyDown: (e: { key: string; shiftKey: boolean; preventDefault(): void }) => { if (sendMenuOn && isContextMenuKey(e)) { e.preventDefault(); setSendMenuOpen(true); } },
    onClick: (e: { preventDefault(): void }) => { if (holdFired.current) { holdFired.current = false; e.preventDefault(); } },
  };
  const submit = async (mode: SendMode, confirmed = false, correction = false, moveOn = false) => {
    if (sessionId && agentGone) return; // Ticket 1387: the line above says why; nothing is sent
    if (handedOff) return; // ticket 77: the terminal holds this chat (the text stays for after Return to chat)
    // ticket 2019, 2023: while the background service is silent a message in an open chat is shown as waiting and goes once it answers. Everything
    // else (a new chat, a command, shell mode, the coordinator) keeps its words in the box; the line above says why.
    if (useEngine.getState().down && (!sessionId || shell || coordinator || textRef.current.trim().startsWith('/'))) return;
    if (searchRef.current) { endSearch(); return; } // the box holds a history query: put the draft back, send nothing
    if (editingRef.current) { await finishEdit(); return; } // ticket 358: Enter while the editor holds the draft takes its text back first; a second Enter sends
    if (shell) { await runShell(); return; } // ticket 357: Enter in shell mode runs the command; nothing is sent to the agent
    // ticket 1925: a picture or file still being prepared belongs to this message: it goes when the chip is in.
    if (heldSend.hold({ mode, confirmed, correction, moveOn })) return;
    // State still holds the text until the next paint. A second submit in this same turn must see the box as already taken.
    const body = textRef.current.trim();
    if (!body && att.itemsRef.current.length === 0) return;
    // Send now, Correct course, Send and start the next chat, and the bar's own choices stay messages.
    if (sessionId && answering && offers && !confirmed && !correction && !moveOn && choice === null && (mode === 'send' || mode === 'queue')) { answerFromBox(sessionId); return; }
    // ticket 1887: /btw is the app's own: a side question, never a message. The text stays when it cannot be asked here.
    const btw = SIDE_COMMAND.exec(body);
    if (btw) {
      if (askAside(client, idxStore.getState(), sessionId ?? null, btw[1] ?? '')) { textRef.current = ''; setText(''); setHist(HISTORY_IDLE); }
      return;
    }
    // ticket 1436: a new chat whose CLI the notice above found missing or signed out is not started (it could only fail, three ways at
    // once). The text stays; the notice with its fix (Install, Sign in) is pointed at. A second Enter sends anyway (the check can be wrong).
    if (!sessionId && useCliReadiness.getState().blocked && heldFor.current !== body && !body.startsWith('/')) {
      heldFor.current = body;
      useCliReadiness.setState({ held: true });
      const box = document.querySelector<HTMLElement>('[data-preflights]');
      if (box) {
        box.scrollIntoView({ block: 'nearest' });
        box.dataset.attention = '1';
        window.setTimeout(() => { delete box.dataset.attention; }, SEND_HOLD.ringMs);
      }
      return;
    }
    // ticket 1648: the person can always send. The first Enter on a held message sets the reminder and says so; Enter again with the same text sends it.
    const held = chatLimit.reach && limitHeldFor.current !== body ? chatLimit.reach : null;
    if (held && sessionId && projectId) limitHeldFor.current = body;
    if (held && sessionId && projectId && held.resetsAt !== undefined) {
      toast({ title: LIMIT_REACHED.copy.sendAgain });
      await armLimitReminder({
        profileId: chatLimit.account?.id ?? sessionId, accountLabel: chatLimit.account?.label ?? LIMIT_REACHED.fallbackAccount,
        windowName: held.name, resetsAt: held.resetsAt, projectId, sessionId,
      });
      return;
    }
    // ticket 224: a picture that could not be read is never silently left out of the message: fix it (Retry) or remove it first.
    if (att.failed.length > 0) {
      toast({ title: `${att.failed[0]!.name} didn't attach`, description: 'Retry it or remove it, then send.', tone: 'warning' });
      return;
    }
    // ticket 227: /rewind is the app's own command (the SDK does not run it): it opens the Rewind panel for this chat's latest prompts.
    if (att.texts.length === 0 && att.items.length === 0 && /^\/rewind\s*$/.test(body)) {
      if (!sessionId) { toast({ title: 'Nothing to rewind yet', description: 'Send a prompt first.' }); return; }
      setText('');
      useRewind.getState().open(sessionId);
      return;
    }
    // ticket 1843: a typo of a command (`/compat`) is not sent to the agent as a message: the box offers the real name.
    // ticket 1925: it is held once; Enter again on the same text sends it as typed (a custom command near a known name).
    const typo = att.texts.length === 0 && att.items.length === 0 && heldTypo.current !== body ? unknownCommand(body, commandNames.current) : null;
    if (typo) { heldTypo.current = body; setUnknownCmd(typo); return; }
    setUnknownCmd(null);
    const termCmd = att.texts.length === 0 ? terminalCommand(body, terminalNames.current) : null;
    if (termCmd) {
      // ticket 1925: the app opens the chat in its terminal; the command is typed there by the person. The text stays when nothing can open.
      if (!sessionId || (await actions.openTerminal(sessionId)) === null) { toast({ title: RENDERER.terminalCommand.needsChat(termCmd), tone: 'warning' }); return; }
      setText('');
      const copied = await navigator.clipboard.writeText(`/${termCmd}`).then(() => true, () => false);
      toast({ title: RENDERER.terminalCommand.typeThere(termCmd, copied) });
      return;
    }
    // ticket 1969: only some agents can skip a card. For the others Send now with a card waiting is the ordinary send (the bar asks first).
    if (mode === 'now' && pending && sessionId && !canSkip) mode = 'send';
    // ticket 199: Gemini takes no message while it works. Say so; nothing is faked as sent. (Before the ticket 1407 switch below, so a Skip
    // reaches only a CLI that takes Send now.)
    if (mode === 'now' && midTurn && words.noNow !== undefined) {
      toast({ title: `${SENDING.names.sendNow} isn't available for ${words.name}`, description: words.noNow, tone: 'warning' });
      return;
    }
    // ticket 199: an approval or question is waiting. The agent cannot read the message until it is answered, so ask first
    // (the text stays); a second press of the same key is the answer. Typing never approves anything.
    // ticket 1407: with a QUESTION waiting, a new message is a new instruction: Enter's choice is Skip the card and send now (the question is
    // dismissed, never answered for the person). An approval keeps Send anyway on Enter.
    // ticket 2032: over a request the line under the words already says Return sends them after the answer, so it does, once.
    if (pending && sessionId && mode !== 'redirect' && mode !== 'now' && choice === null && (saysAfter || resumesWith)) confirmed = true;
    if (pending && sessionId && mode !== 'redirect' && !confirmed && choice === null) {
      setChoice(mode === 'now' || enterSkips ? 'now' : 'queue');
      return;
    }
    // The second Enter does what the bar marks with ↵ now.
    if (pending && !confirmed && choice !== null && mode === 'queue' && enterSkips) mode = 'now';
    setChoice(null);
    textRef.current = '';
    setText('');
    // ticket 1992: said here too, because sending and moving on can leave the chat before the empty box is ever drawn.
    if (sessionId) noteUnsent(sessionId, false);
    setHist(HISTORY_IDLE);
    const attachments = attachmentRefs;
    // ticket 507: Correct course sends the short brief made from the typed text (never a model); everything else about the send is unchanged.
    const message = att.compose(correction ? composeBrief(body) : body);
    const snapshot = att.items;
    clearAttachments();
    const key = draftKey.current;
    const becameBefore = idxStore.getState().draftBecame;
    if (sessionId) window.dispatchEvent(new CustomEvent(RENDERER.ownSendEvent, { detail: sessionId }));
    const result = coordinator ? await actions.askAppMaster(message, attachments) : await actions.send({ text: message, attachments, mode: pending && mode === 'send' ? 'queue' : mode, ...(moveOn ? { moveOn } : {}) });
    if (result.sent) return;
    // ticket 663: its bubble stayed in the chat, marked not sent, with Retry and Edit: one copy, not a second one in the box.
    if (result.kept === true) return;
    // ticket 46: a prompt that did not leave is never lost: text and attachments go back (anything typed since stays after it).
    // ticket 1868: the chat it was sent from (a draft that became a chat during this send is that chat).
    const became = idxStore.getState().draftBecame;
    const from = became && became !== becameBefore && became.from === key ? became.to : key;
    if (mounted.current && draftKey.current === from) endSearch();
    if (!mounted.current || draftKey.current !== from) {
      // The box went away (e.g. Settings) or shows another chat: text and attachments wait for that chat's box.
      const saved = draftMemory.get(from);
      const before = idxStore.getState().composerDrafts[from] ?? saved?.text ?? '';
      const next = before.trim() ? (body ? `${body}\n${before}` : before) : body;
      draftMemory.set(from, { text: next, attachments: [...saveAttachments(snapshot), ...(saved?.attachments ?? [])] }, true);
      if (next) idxStore.setState((s) => ({ composerDrafts: { ...s.composerDrafts, [from]: next } }));
      if (sessionId && (next || snapshot.length > 0)) noteUnsent(sessionId, true);
      if (snapshot.length > 0) window.dispatchEvent(new CustomEvent(ATTACH_MOVE.draftEvent, { detail: { key: from, attachments: saveAttachments(snapshot) } }));
      return;
    }
    setText((now) => (now.trim() ? `${body}\n${now}` : body));
    att.add(snapshot);
  };

  const heldSend = useHeldSend<{ mode: SendMode; confirmed: boolean; correction: boolean; moveOn: boolean }>(att, key, (a) => void submit(a.mode, a.confirmed, a.correction, a.moveOn));

  /** ticket 1879: send and start the next chat (the key, and its row in the command list). */
  const sendAndNew = () => void submit(midTurn ? 'queue' : 'send', false, false, true);
  useShortcuts({ 'composer.sendAndNew': sendAndNew }, focused);
  // ticket 1960: the review bar knows the box holds something, and its "Send, next" sends it from here.
  const unsent = !shell && (text.trim() !== '' || att.items.length > 0);
  // ticket 1992: leaving the chat keeps the draft, so it keeps the mark: only the box itself can say it is empty.
  useEffect(() => { if (sessionId) noteUnsent(sessionId, unsent); }, [sessionId, unsent]);
  const sendNext = useRef(sendAndNew);
  sendNext.current = sendAndNew;
  useEffect(() => {
    if (!sessionId) return undefined;
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail !== sessionId) return; e.stopImmediatePropagation(); /* one box sends, once */ sendNext.current(); };
    window.addEventListener(SEND_NEXT_EVENT, on);
    return () => window.removeEventListener(SEND_NEXT_EVENT, on);
  }, [sessionId]);

  /** Words that went with an answer leave the box they were typed in, once delivered, and only while they are still the same words. */
  const letGo = (at: string, body: string, pasted: readonly TextAttachment[] = []): void => {
    if (draftKey.current === at && textRef.current.trim() === body) { textRef.current = ''; setText(''); for (const t of pasted) att.remove(t.id); return; }
    const saved = draftMemory.get(at);
    if (draftKey.current !== at && saved?.text.trim() === body) draftMemory.set(at, { ...saved, text: '', attachments: saved.attachments.filter((a) => a.kind !== 'text' || !pasted.some((t) => t.text === a.text)) }, true);
  };
  // ticket 2032: the card on this box can take these words with its answer, and its button says so (chat/boxWords).
  useOfferWords(sessionId, offers, { take: () => { const at = draftKey.current; const body = textRef.current.trim(); const pasted = att.texts; return { text: att.compose(body), sent: () => letGo(at, body, pasted) }; }, bring: focusBox });
  /** ticket 199: a question with exactly one question can take the typed text as its answer. */
  const questions = waitingCard && (waitingCard.isQuestion === true || waitingCard.tool === 'AskUserQuestion') ? parseQuestions(waitingCard.input) : null;
  const canAnswer = questions !== null && questions.length === 1 && text.trim() !== '' && att.items.length === 0;
  const pick = (c: BlockedChoice) => {
    if (c === 'send-anyway') { void submit('queue', true); return; }
    if (c === 'skip-card') { void submit('now', true); return; }
    if (c === 'use-as-answer') {
      const q = questions?.[0];
      const body = text.trim();
      if (!q || !waitingCard || !sessionId || !body) return;
      setChoice(null);
      // ticket 1925: the text stays until the answer is delivered; typed words are never dropped with a failed answer.
      const at = draftKey.current;
      void actions.answerPermission(sessionId, waitingCard.id, 'allow', { answers: { [q.question]: q.multiSelect ? [body] : body } }).then((delivered) => { if (delivered) letGo(at, body); });
      focusBox();
      return;
    }
    // Answer the card first: the text stays; the keyboard goes to the card (it takes 1 / 2 / 3), and comes back here once it is answered.
    setChoice(null);
    const card = sessionId ? [...document.querySelectorAll<HTMLElement>(`[data-permission-card="${sessionId}"]`)].find((c) => !c.closest('[hidden]')) : undefined;
    if (card) { card.scrollIntoView({ block: 'nearest' }); card.focus({ preventScroll: true }); } else focusBox();
  };

  /**
   * ticket 357: run what is in the box. Only ever from the person's Enter (or the Run button). Not in a chat that has not started yet,
   * not while an approval card waits (a question does not count), and the first time only after a plain explanation.
   */
  const runShell = async (confirmed = false) => {
    const command = text.trim();
    if (command === '' || handedOff) return;
    if (!sessionId) { setShellNote(true); return; } // ticket 1183 (UX-28): the reason shows under the box, not in a corner toast
    if (pending && questions === null) { toast({ title: SHELL_MODE.copy.waitingApproval, tone: 'warning' }); return; }
    if (!useShellSettings.getState().loaded) await loadShellSettings(client);
    if (!useShellSettings.getState().explained && !confirmed) { setExplaining(true); return; }
    setExplaining(false);
    // ticket 363: the box drops back to normal after each run (the CLI docs say nothing about staying); a new `!` goes back in. A refused run keeps the command and the mode.
    if (await actions.runShell(sessionId, command) && mounted.current) { setText(''); setShell(false); setHist(HISTORY_IDLE); }
    focusBox();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // ticket 1353: Esc Esc is two presses in a row. Any other key between them (typing, opening the / menu) starts the count again.
    if (e.key !== 'Escape') lastEsc.current = 0;
    // Ticket 352: Ctrl+R opens the history search; while it is open the box holds the query and these keys belong to it.
    if (hitShortcut(e.nativeEvent, 'composer.sendAndNew') && !e.nativeEvent.isComposing) { e.preventDefault(); sendAndNew(); return; }
    if (hitShortcut(e.nativeEvent, 'composer.historySearch') && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!search) { setSearch({ draft: encodeBox(shell, text), active: 0 }); setText(''); setTrigger(null); setHist(HISTORY_IDLE); }
      else setSearch({ ...search, active: searchHits.length === 0 ? 0 : (search.active + 1) % searchHits.length });
      return;
    }
    if (search && !e.nativeEvent.isComposing) {
      const take = (at: number) => { const hit = searchHits[at]; setSearch(null); if (hit) { const shown = putBox(hit.text); requestAnimationFrame(() => box.current?.setSelectionRange(shown.length, shown.length)); } else putBox(search.draft); };
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = searchHits.length; if (n > 0) setSearch({ ...search, active: (search.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); take(search.active); return; }
      if (e.key === 'Escape') { e.preventDefault(); setSearch(null); putBox(search.draft); return; }
    }
    let typedWhole = false;
    if (menuOpen && trigger) {
      const menuKeys = shortcutInfo('composer.menu').keys;
      const menuName = e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowUp' ? 'up' : e.key === 'Enter' ? 'enter' : e.key === 'Tab' ? 'tab' : e.key === 'Escape' ? 'esc' : '';
      const menuHit = menuName !== '' && menuKeys.includes(menuName);
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && menuHit) { e.preventDefault(); setActiveOpt(moveActive(menuOptions, activeOpt, e.key === 'ArrowDown' ? 1 : -1)); return; }
      if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); setActiveOpt(jumpActive(menuOptions, activeOpt, e.key === 'PageDown' ? 'pageDown' : 'pageUp')); return; }
      // ticket 1925: a command typed in full that takes nothing after it is sent by this Enter (Tab still completes it).
      typedWhole = e.key === 'Enter' && trigger.kind === '/' && menuHit && commandList.current.some((c) => c.name === activeOpt && !c.argumentHint && !c.insert && text.trim() === `/${c.name}`);
      if (typedWhole) setTrigger(null);
      else if ((e.key === 'Enter' || e.key === 'Tab') && activeOpt && menuHit) { e.preventDefault(); const opt = menuOptions.find((o) => o.id === activeOpt); if (opt) complete(trigger.kind === '@' ? `@${opt.id}` : `/${opt.id}`); return; }
      // Nothing to pick ("No matching …"): the menu closes and Enter does what it does without one (send).
      if (e.key === 'Enter' && !activeOpt && menuHit) setTrigger(null);
      // ticket 1353: the Esc that closes the / or @ menu is never the first of an Esc Esc (the next one must not clear the text).
      if (e.key === 'Escape' && menuHit) { e.preventDefault(); setTrigger(null); lastEsc.current = 0; layerClosedAt.current = Date.now(); return; }
    }
    // Ticket 358: the CLI's Ctrl+S (stash / bring back), Ctrl+G (edit in the editor) and Option+P (switch model).
    if (!search && !e.nativeEvent.isComposing) {
      if (hitShortcut(e.nativeEvent, 'composer.stash')) { e.preventDefault(); stashKey(); return; }
      if (hitShortcut(e.nativeEvent, 'composer.editor')) { e.preventDefault(); void editDraft(); return; }
      if (hitShortcut(e.nativeEvent, 'composer.model')) { e.preventDefault(); e.currentTarget.closest('form')?.querySelector<HTMLElement>('[data-picker=model], [data-picker=all]')?.click(); return; }
    }
    // Ticket 357 shell mode keys, as in the CLI: Esc leaves (the command stays in the box); Backspace or Ctrl+U on an empty box leaves;
    // Ctrl+C on an empty box stops the command that is running, else leaves. Everything else is the box as usual.
    if (shell && !e.nativeEvent.isComposing) {
      if (e.key === 'Escape') { e.preventDefault(); leaveShell(); return; }
      if (text === '' && (e.key === 'Backspace' || (e.key === 'u' && e.ctrlKey && !e.metaKey && !e.altKey))) { e.preventDefault(); leaveShell(); return; }
      if (text === '' && e.key === 'c' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (runningShell && sessionId) void actions.stopShell(sessionId, runningShell); else leaveShell();
        return;
      }
    }
    // ticket 401: Tab in the empty box puts the first suggested next message in it (never sends); a click on a chip does the same.
    if (hitShortcut(e.nativeEvent, 'composer.acceptNextStep') && !e.nativeEvent.isComposing && steps.length > 0 && !search && !menuOpen) {
      e.preventDefault();
      takeStep(steps[0] ?? '');
      return;
    }
    // Ticket 351: Shift+Tab cycles the permission mode, like the CLI. With no other mode to go to (Gemini) it keeps its normal job (focus back).
    if (hitShortcut(e.nativeEvent, 'composer.cycleMode') && !e.nativeEvent.isComposing) {
      const next = nextMode(mode, allowedModes as readonly (typeof mode)[]);
      if (next) {
        e.preventDefault();
        void actions.setMode(next);
        setModeNote(`Mode: ${permissionModeInfo(next).label}`);
        return;
      }
    }
    // Ticket 351: Ctrl+C clears the typed text (↑ brings it back); on an empty box while a turn runs it asks to stop, like the CLI's interrupt.
    if (hitShortcut(e.nativeEvent, 'composer.clearCtrlC') && !e.nativeEvent.isComposing && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
      if (text.trim().length > 0) {
        e.preventDefault();
        setCleared((c) => [...c, encodeBox(shell, text)]);
        setText('');
        setHist(HISTORY_IDLE);
        return;
      }
      // ticket 363: after a run the box is in normal mode, so Ctrl+C on the empty box still stops the command that is running.
      if (runningShell && sessionId) { e.preventDefault(); void actions.stopShell(sessionId, runningShell); return; }
      if (sessionId && working) { e.preventDefault(); askStop(sessionId); return; }
    }
    // ticket 1887: an open side question is a layer: this Esc closes it and does nothing else (no Stop, no Rewind).
    if (e.key === 'Escape' && !e.nativeEvent.isComposing && sessionId && useAside.getState().chats[sessionId]) {
      e.preventDefault();
      closeAside(client, sessionId);
      lastEsc.current = 0;
      return;
    }
    // Ticket 359: when vim keys are on, Esc is normal mode (it does not stop a turn). Shell, history search and the @ / menu keep their keys.
    if (vimOn && !shell && !search && !(menuOpen && trigger) && !e.nativeEvent.isComposing) {
      const el = e.currentTarget;
      const next = applyVimKey(
        { text: el.value, head: el.selectionStart, memory: vimMem.current },
        { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, isComposing: false },
      );
      vimMem.current = next.box.memory;
      if (next.handled) {
        e.preventDefault();
        setVimMode(next.box.memory.mode);
        if (next.box.text !== el.value) {
          editText(next.box.text, true);
          setHist(HISTORY_IDLE);
          setTrigger(null);
        }
        const caret = next.box.head;
        requestAnimationFrame(() => box.current?.setSelectionRange(caret, caret));
        return;
      }
    }
    // ticket 2003: Esc takes back an armed Redirect; nothing else happens on this press.
    if (e.key === 'Escape' && redirectArmed !== null && redirectArmed === text && working && !e.nativeEvent.isComposing) { e.preventDefault(); setRedirectArmed(null); return; }
    // ticket 199: Esc on the "waiting card" choice goes back to the card (the text stays in the box).
    if (e.key === 'Escape' && choice !== null && !e.nativeEvent.isComposing) { e.preventDefault(); pick('answer-first'); return; }
    // Ticket 1183: a layer that is open keeps this Esc (it only closes). With none open, queued messages go together; with nothing queued,
    // "Stop with a single Esc" (off by default) stops. Ctrl+Enter on an empty box is the other way to send the queue.
    if (e.key === 'Escape' && !e.nativeEvent.isComposing && sessionId && working) {
      if (useOverlayStore.getState().count > 0) return;
      e.preventDefault();
      requestStop(sessionId);
      return;
    }
    // ticket 227: Esc Esc on an idle chat with an empty message box opens Rewind (the claude CLI's key). While a turn runs Esc keeps
    // meaning "Stop this turn?" (above), so the two never compete; an open dialog or menu keeps its own Esc.
    if (hitShortcut(e.nativeEvent, 'rewind.open') && !e.nativeEvent.isComposing && sessionId && !working && text.length === 0 && att.items.length === 0) {
      const now = Date.now();
      if (layerJustClosed()) { lastEsc.current = 0; return; }
      const twice = now - lastEsc.current <= REWIND.doubleEscMs;
      lastEsc.current = twice ? 0 : now;
      if (twice && useOverlayStore.getState().count === 0 && (idxStore.getState().messages[sessionId] ?? []).some((m) => m.role === 'user')) {
        e.preventDefault();
        useRewind.getState().open(sessionId);
        return;
      }
    }
    // Ticket 351: Esc Esc with text in the box clears it and keeps it in history (↑ brings it back), like the CLI. Esc while a turn runs still asks to stop (above).
    if (hitShortcut(e.nativeEvent, 'composer.clearDraft') && !e.nativeEvent.isComposing && !working && text.length > 0 && useOverlayStore.getState().count === 0) {
      const now = Date.now();
      // ticket 1353: an Esc right after one that closed a layer (a menu, the / menu) only starts the count; it never clears by surprise.
      if (layerJustClosed()) { lastEsc.current = now; layerClosedAt.current = 0; return; }
      const twice = now - lastEsc.current <= REWIND.doubleEscMs;
      lastEsc.current = twice ? 0 : now;
      if (twice) {
        e.preventDefault();
        setClearedNote(true);
        setCleared((c) => [...c, encodeBox(shell, text)]);
        setText('');
        setHist(HISTORY_IDLE);
        return;
      }
    }
    const el = e.currentTarget;
    if (onLeave && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
      const edge = e.key === 'ArrowDown' ? el.selectionStart === el.value.length : el.selectionEnd === 0;
      if (edge && onLeave(e.key === 'ArrowDown' ? 'first' : 'last')) { e.preventDefault(); return; }
    }
    const rows = (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey ? caretRows(el) : null;
    // ticket 1183 (UX-30): sending the queue now is its own key (Ctrl+Enter with an empty box), never Esc.
    if (e.key === 'Enter' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && sessionId && working && text.length === 0 && queuedCount > 0) {
      e.preventDefault();
      void sessionActions.sendQueuedNow(sessionId);
      return;
    }
    const intent = keyIntent(
      { key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, isComposing: e.nativeEvent.isComposing },
      { working: midTurn, menuOpen: menuOpen && !typedWhole && !(e.key === 'Enter' && !activeOpt), caretAtStart: el.selectionStart === 0 && el.selectionEnd === 0, caretAtEnd: el.selectionStart === el.value.length, empty: text.length === 0, browsingHistory: hist.index !== null, ...(rows ? { firstRow: rows.first, lastRow: rows.last } : {}) },
    );
    if (intent === 'none') return;
    e.preventDefault();
    if (intent === 'history-prev' || intent === 'history-next') {
      const r = historyStep(hist, intent === 'history-prev' ? 'prev' : 'next', prompts, encodeBox(shell, text));
      setHist(r.state);
      putBox(r.text); // ticket 357: an earlier `!` command comes back in shell mode
      return;
    }
    if ((intent === 'send' || intent === 'queue') && suggested && text === suggested.text && !suggested.held) {
      setSuggested({ ...suggested, held: true });
      return;
    }
    // ticket 2003: nothing is stopped before the screen says so. A held key never confirms itself. Only a working chat is stopped
    // (actions `sendTo`): behind a waiting card the words are queued, so nothing is promised there.
    if (intent === 'redirect' && working && !shell && (text.trim() !== '' || att.items.length > 0)) {
      if (e.repeat) return;
      if (redirectArmed !== text) { setRedirectArmed(text); return; }
      setRedirectArmed(null);
    }
    void submit(intent);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(midTurn ? 'queue' : 'send');
  };

  // ticket 1949: what stops a send here, with its one button. One at a time; it stands in the slot above the box.
  const S = CALM_SCREEN.slot;
  const again = () => { if (text.trim() || att.items.length > 0) void submit('send'); else void actions.retrySession(); };
  const clearedAgain = () => { idxStore.setState({ claudeNotice: null }); again(); };
  const setup = (node: ReactNode) => ({ order: 1, line: S.setup, node });
  const waitingHint = ownAnswer ? QUESTION_STEPS.copy.otherPlaceholder : stoppedCard || waitingCard?.elicitation !== undefined || waitingCard?.isQuestion === true || waitingCard?.tool === 'AskUserQuestion' ? WORDS.box.message
    : waitingCard?.tool === 'ExitPlanMode' ? WORDS.box.plan : WORDS.box.request;
  const blocker: { order: number; line: string; node: ReactNode } | null = (() => {
    if (sessionId && agentGone) return { order: 1, line: S.agentOff, node: <AgentStateLine profileId={accountId} /> };
    if (!sessionId && allOff) return { order: 1, line: S.agentOff, node: <AllAgentsOffLine /> };
    if (handedOff && sessionId) {
      return { order: 2, line: S.handoff, node: (
        <div role="status" data-testid="handoff-banner" className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
          <SquareTerminal aria-hidden className="size-icon-sm shrink-0" />
          <span className="min-w-0 flex-1"><span className="font-medium text-foreground">{CHAT_SYNC.bannerTitle}</span> · {CHAT_SYNC.bannerDetail}</span>
          <Button size="sm" variant="secondary" disabled={returning}
            onClick={() => leaveTerminal.confirmSwitch(sessionId, () => { setReturning(true); void actions.returnToChat(sessionId).finally(() => setReturning(false)); })}>
            {CHAT_SYNC.returnLabel}
          </Button>
        </div>
      ) };
    }
    if (claudeNotice && projectId) {
      // ticket 1969: an agent with no card of its own is named for itself, never offered Claude's install.
      if (claudeNotice.cli === 'kimi' || claudeNotice.cli === 'opencode') return setup(<OtherSetupNotice message={(claudeNotice.cli === 'kimi' ? KIMI_CLI : OPENCODE_CLI).notFoundMessage} onRetry={clearedAgain} />);
      const Notice = claudeNotice.cli === 'cursor' ? CursorSetupNotice : claudeNotice.cli === 'grok' ? GrokSetupNotice : claudeNotice.cli === 'gemini' ? GeminiSetupNotice : ClaudeSetupNotice;
      return setup(<Notice kind="missing" className="mb-2" detail={claudeNotice.detail} onRetry={clearedAgain} />);
    }
    if (!stoppedReason || working) return null;
    if (stoppedReason === KIMI_CLI.notFoundMessage || stoppedReason === OPENCODE_CLI.notFoundMessage) return setup(<OtherSetupNotice message={stoppedReason} onRetry={again} />);
    if (stoppedReason === CLAUDE_CLI.notFoundMessage) return setup(<ClaudeSetupNotice kind="missing" className="mb-2" onRetry={again} />);
    if (stoppedReason === GROK_CLI.notFoundMessage) return setup(<GrokSetupNotice kind="missing" className="mb-2" onRetry={again} />);
    if (stoppedReason.includes(GROK_ERRORS.not_signed_in)) return setup(<GrokSetupNotice kind="signed-out" className="mb-2" retryLabel="I signed in, try again" onRetry={again} />);
    if (stoppedReason === CURSOR_CLI.notFoundMessage) return setup(<CursorSetupNotice kind="missing" className="mb-2" onRetry={again} />);
    if (stoppedReason.includes(CURSOR_CLI.signedOutLead)) return setup(<CursorSetupNotice kind="signed-out" className="mb-2" retryLabel={CLI_READINESS.signedInRetry} onRetry={again} />);
    if (stoppedReason.includes(CURSOR_CLI.updateMarker) && cursorBuildIsOld(cursorVersionFromHint(stoppedReason))) return setup(<CursorSetupNotice kind="old-build" version={cursorVersionFromHint(stoppedReason)} className="mb-2" onRetry={again} />);
    if (stoppedReason === GEMINI_CLI.notFoundMessage) return setup(<GeminiSetupNotice kind="missing" className="mb-2" onRetry={again} />);
    // ticket 926: any other reason is the error card at the end of the transcript (chat/StopErrorCard: what went wrong, Retry, Copy, Diagnostics).
    if (sessionId && messageCount === 0) return { order: 0, line: S.start, node: <StartFailure sessionId={sessionId} message={stoppedReason} surface="chat" onRetry={() => { void actions.retrySession(); }} /> };
    return null;
  })();

  return (
    <div className={cn('mx-auto w-full', coordinator ? 'pb-2' : cn('px-gutter pb-4', readingWidth))}>
      {slotChat !== null ? <SlotLines chat={slotChat} /> : null}
      {leaveTerminal.dialog}
      <HighRiskArrivalsMemo sessionId={sessionId} />
      {blocker ? <SlotItem rank="blocker" order={blocker.order} line={blocker.line}>{blocker.node}</SlotItem> : null}
      <SpendBannerMemo profileId={accountId} sessionId={sessionId} />
      {sessionId ? null : <DraftLimit />}
      {choice !== null && pending ? <SendChoice canSkip={canSkip} question={questions !== null} canAnswer={canAnswer} mode={choice} enterSkips={enterSkips} stopped={stoppedCard} onPick={pick} /> : null}
      <span aria-live="polite" className="sr-only">{modeNote}</span>
      {sessionId ? null : <SwitchNote />}
      {editing ? <EditingNote editor={editor.label} onDone={() => { void finishEdit(); }} /> : null}
      {suggested && suggested.held && text === suggested.text ? <p role="status" data-testid="next-step-review" className="mb-2 px-1 text-xs text-muted-foreground">{NEXT_STEPS.copy.reviewNote}</p> : null}
      {steps.length > 0 && sessionId ? nextStepChips() : null}
      {stash.length > 0 && !editing ? <StashNote list={stash} onRestore={restoreStash} onDrop={() => { stashPop(key); focusBox(); }} /> : null}
      <ContextReviewAboveSend draftText={shown} setDraftText={(t) => editText(t)} sessionId={sessionId} projectId={projectId} refreshKey={messageCount} />
      {explaining && shell ? (
        <SlotItem rank="opened" order={2} line={CALM_SCREEN.slot.shell}>
          <ShellFirstUse folder={folderName} onCancel={() => { setExplaining(false); focusBox(); }}
            onRun={() => { void saveShellSettings(client, { shellModeExplained: true }).then(() => runShell(true)); }} />
        </SlotItem>
      ) : null}
      {sessionId && !shell && helperUnshown ? <SlotItem rank="request" order={4} line={CALM_SCREEN.slot.helper}><StatusLine sessionId={sessionId} /></SlotItem> : null}
      {sessionId ? <RequestDockSlot sessionId={sessionId} /> : null}
      <form
        aria-label="Composer"
        data-testid="composer"
        {...(midTurn && !shell && words.hint ? { 'aria-description': words.hint } : {})}
        data-mode={shell ? 'shell' : undefined}
        {...{ [FOLDER_DROP.ownerAttr]: 'composer' }}
        onSubmit={onSubmit}
        // Enter/leave stop here so the chat column's zone steps aside while the pointer is over the slab.
        onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation(); }}
        // ticket 1857: only a file drag over the form's own DOM shows the overlay (a portal child such as the model panel bubbles its React events here), and it clears itself when the dragover stream stops (a drag that ended elsewhere sends no leave).
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; if (!e.currentTarget.contains(e.target as Node)) return; setDragging(true); if (dragTimer.current) clearTimeout(dragTimer.current); dragTimer.current = setTimeout(() => setDragging(false), COMPOSER.dragIdleMs); } }}
        onDragLeave={(e) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation(); if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault(); e.stopPropagation(); setDragging(false);
          // ticket 390: a folder dropped here still attaches as context, and the toast offers it as a project too.
          const folders = foldersOf(readDrop(e.dataTransfer, (f) => preload().pathForFile(f)));
          if (folders.length > 0) {
            const name = folders[0]!.split('/').filter(Boolean).pop() ?? folders[0]!;
            toast({ title: FOLDER_DROP.composerOffer(folders.length > 1 ? `${folders.length} folders` : name), description: FOLDER_DROP.composerOfferDetail, tone: 'neutral',
              action: { label: FOLDER_DROP.openAsProject, onClick: () => { void actions.addFolders(folders); } }, durationMs: FOLDER_DROP.hintMs * 2 });
          }
          void att.addFiles(Array.from(e.dataTransfer.files), 'drop');
        }}
        className="flex flex-col gap-2"
      >
      {/* v5: the model panel floats, anchored to the model chip (it is never part of the page flow: opening or closing it moves nothing). */}
      <SwitchTrayMemo scope={switcherScope(sessionId, projectId)} anchorRef={modelChip} typed={shown} takeText={() => editText('')} focusComposer={() => box.current?.focus()} />
      <EngineLine />
      {sessionId && !engineDown ? <LiveAboveBox key={`live-${sessionId}`} sessionId={sessionId} /> : null}
      <div
        // A waiting request and Run without asking draw their own bar; this one is for the engine and a running turn.
        {...railProps(engineDown ? 'needs' : working && sessionId && !pending && mode !== 'bypass' ? 'working' : undefined)}
        className={cn(
          'composer-surface relative flex flex-col transition-quick',
          dragging && 'ring-2 ring-ring/40',
        )}
      >
        {dragging ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 layer-float flex items-center justify-center rounded-xl bg-background/80 text-sm font-medium text-foreground">
            {COMPOSER.dropToAttach}
          </div>
        ) : null}
        {sizing.edge}
        {vimOn && !shell ? (
          <div data-vim-mode={vimMode} className="flex items-center px-4 pt-2 text-xs text-muted-foreground">
            <span aria-live="polite">{vimMode === 'normal' ? VIM_COMPOSER.copy.normal : VIM_COMPOSER.copy.insert}</span>
          </div>
        ) : null}
        {shell ? (
          <div data-shell-label className="flex min-w-0 items-center gap-2 px-4 pt-2.5 text-xs font-medium text-foreground">
            <SquareTerminal aria-hidden className="size-icon-sm shrink-0" />
            <Truncate text={folderName ? SHELL_MODE.copy.label(folderName) : SHELL_MODE.copy.labelShort} {...(chatFolder ? { full: chatFolder } : {})} />
            <span className="ml-auto shrink-0 font-normal text-muted-foreground">{SHELL_MODE.copy.leave}</span>
          </div>
        ) : null}
        {clearedNote && text === '' ? <p data-draft-cleared role="status" className="px-4 pt-2 text-xs text-muted-foreground">{COMPOSER.draftCleared.text}</p> : null}
        {heldSend.line}
        {working && !shell && redirectArmed !== null && redirectArmed === text ? <p data-redirect-armed role="status" className="px-4 pt-2 text-xs text-muted-foreground">{SENDING.redirectAgain(formatShortcut(keysFor('composer.redirect')))}</p> : null}
        {shell && shellNote ? (
          <p data-shell-note role="status" className="flex flex-wrap items-center gap-2 px-4 pt-1 text-xs text-muted-foreground">
            <span className="min-w-0">{SHELL_MODE.copy.needsChat}</span>
            <Button size="sm" variant="quiet" data-shell-send-as-message onClick={() => { setText(`!${text}`); setShell(false); setShellNote(false); setSendAsMessage(true); }}>{SHELL_MODE.copy.sendAsMessage}</Button>
          </p>
        ) : null}
        {search ? (
          <HistorySearchList hits={searchHits} active={search.active} onActive={(active) => setSearch({ ...search, active })}
            onPick={(at) => { const hit = searchHits[at]; setSearch(null); putBox(hit ? hit.text : search.draft); focusBox(); }} />
        ) : null}
        {unknownCmd && text.trim() === `/${unknownCmd.typed}` ? (
          <p role="status" data-testid="unknown-command" className="px-4 pt-1 text-xs text-muted-foreground">
            {RENDERER.unknownCommand.before(unknownCmd.typed)}
            <Button size="sm" variant="quiet" data-testid="unknown-command-fill" onClick={() => { setText(`/${unknownCmd.suggestion}`); textRef.current = `/${unknownCmd.suggestion}`; setUnknownCmd(null); focusBox(); }}>{`/${unknownCmd.suggestion}`}</Button>
            {RENDERER.unknownCommand.after}
          </p>
        ) : null}
        {menuOpen && trigger ? (
          <ComposerMenu trigger={trigger} projectId={projectId} sessionId={sessionId} folder={chatFolder} activeId={activeOpt}
            onActiveChange={setActiveOpt} onOptions={onOptions} onSelect={complete} onCommands={onCommands} />
        ) : null}
        <AttachmentStrip items={att.items} onRemove={att.remove} onReplace={att.replace} onInline={(a) => {
          att.remove(a.id);
          editText((t) => `${t}${t && !/\s$/.test(t) ? '\n' : ''}${a.text}`);
          box.current?.focus();
        }} />
        {mayNameAChat(text) ? <Suspense fallback={null}><ChatRefChips text={text} onRemove={(id) => { const now = splitTagged(textRef.current); setText(joinTagged(stripChatRef(now.shown, id), now.tags.split('\n').filter((l) => !l.endsWith(`/chat/${id})`)).join('\n'))); box.current?.focus(); }} /></Suspense> : null}
        <textarea
          ref={box}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            const pasted = e.clipboardData?.getData?.('text/plain') ?? '';
            // Spreadsheet / rich copies carry text plus a rendered image of it: the text is the content. Files
            // with a path (Finder) or a bare image (screenshot) attach.
            const onDisk = files.some((f) => preload().pathForFile(f) !== '');
            if (files.length > 0 && (onDisk || !pasted)) { e.preventDefault(); void att.addFiles(files, 'paste'); return; }
            if (!pasted) return;
            const kind = classifyPaste(pasted);
            if (kind.kind === 'inline' || ownAnswer) return; // the textarea keeps it as typed text, whitespace and all
            e.preventDefault();
            const el = e.currentTarget;
            const sel = { start: el.selectionStart, end: el.selectionEnd };
            const snapshot = el.value;
            const pastedKey = draftKey.current;
            // A slow answer must not write into a chat you have since left, or over text you typed while it was resolving.
            const inline = () => {
              if (draftKey.current !== pastedKey) return;
              const live = box.current?.value ?? snapshot;
              if (live !== snapshot) return;
              const r = spliceText(snapshot, sel.start, sel.end, pasted);
              editText(r.text);
              setTrigger(detectTrigger(r.text, r.caret)); // a pasted `/rev` opens the menu like typing it
              requestAnimationFrame(() => box.current?.setSelectionRange(r.caret, r.caret));
            };
            if (kind.kind === 'text') { att.addText(pasted); return; }
            // Absolute paths / file URLs: attach the ones that exist; if none do, it was just text.
            const from = att.origin();
            void att.track(preload().prepareAttachments(kind.paths), from).then((results) => {
              if (results.some((r) => r.ok)) void att.addPaths(kind.paths, 0, from);
              else inline();
            }, inline);
          }}
          aria-label="Message"
          onFocus={() => { const st = useSwitcher.getState(); if (st.scope === switcherScope(sessionId, projectId)) st.close(); }}
          rows={1}
          value={shown}
          disabled={blocked}
          onChange={(e) => {
            const v = e.target.value;
            // ticket 357: a `!` first on an empty box switches to shell mode and is not part of the command, like the CLI.
            // ticket 1183 (UX-28): only when the person TYPES it; pasted text that starts with `!` stays text, "!" and all.
            const typed = (e.nativeEvent as InputEvent).inputType === 'insertText';
            // R3-08: a new chat (no session yet) keeps a leading "!" as text. Shell mode is for a chat that already exists.
            const bang = shortcutInfo('composer.shellMode').keys[0] ?? '';
            if (!shell && !search && shellOn && sessionId && !ownAnswer && text === '' && bang !== '' && v.startsWith(bang) && typed && hist.index === null) { enterShell(v.slice(bang.length)); return; }
            if (shellNote) setShellNote(false);
            if (clearedNote) setClearedNote(false);
            if (search) setSearch({ ...search, active: 0 });
            // ticket 1884: a pasted or dropped chat link leaves the box for its chip; the caret stays with the words around it.
            const inserted = !/^(insertText|insertLineBreak|insertCompositionText|delete|history)/.test((e.nativeEvent as InputEvent).inputType ?? '');
            const caret = e.target.selectionStart;
            const kept = inserted ? splitTagged(tag(v)).shown : v;
            editText(v, !inserted);
            if (kept !== v) { const at = splitTagged(tag(v.slice(0, caret))).shown.length; requestAnimationFrame(() => box.current?.setSelectionRange(at, at)); }
            setTrigger(shell || kept !== v ? null : detectTrigger(v, caret));
            if (hist.index !== null) setHist(HISTORY_IDLE);
          }}
          aria-controls={search ? HISTORY_SEARCH_ID : menuOpen ? COMPOSER_MENU_ID : undefined}
          aria-activedescendant={search ? (searchHits[search.active] ? optionDomId(HISTORY_SEARCH_ID, String(search.active)) : undefined) : menuOpen && activeOpt ? optionDomId(COMPOSER_MENU_ID, activeOpt) : undefined}
          aria-autocomplete="list"
          onKeyDown={onKeyDown}
          placeholder={search ? COMPOSER.historySearchPlaceholder : shell ? SHELL_MODE.copy.placeholder : handedOff ? CHAT_SYNC.composerPlaceholder : pending ? waitingHint : startingChat && !sessionId && !projectId ? COMPOSER.startingPlaceholder : limitReached ? LIMIT_REACHED.copy.hint(chatLimit.reach?.resetsAt !== undefined ? whenText(chatLimit.reach.resetsAt, chatLimit.now) : null) : working ? COMPOSER.steerPlaceholder : coordinator ? MASTER_CHAT.home.copy.boxPlaceholder : masterHere.master ? MASTER_CHAT.master.copy.placeholder : composerPlaceholder(emptySandbox)}
          style={sizing.style}
          className={cn('field-sizing-content w-full resize-none bg-transparent px-4 font-normal text-foreground outline-none placeholder:font-normal placeholder:text-composer-placeholder disabled:opacity-(--idx-effect-disabled-opacity)', shell ? 'pt-1.5 type-code-inline' : 'text-read pe-3.5')}
        />
        {cardLine ? <p data-return-note className="ps-[calc(var(--spacing)*5.5)] pe-4 pb-1 type-meta text-subtle-foreground">{cardLine}</p> : working && !shell && !pending && text.trim() !== '' && SEND_MODE[sendingKind] === 'steer' ? <p data-return-note className="ps-[calc(var(--spacing)*5.5)] pe-4 pb-1 type-meta text-subtle-foreground">{WORDS.box.returnAddsToTurn}</p> : null}
        {/* v5: left, "+" (attach and chat options) and the mode; right, the context ring, the model chip, the mic and Send. The chips give way by shrinking, the model's name last of all and never to nothing. */}
        <div ref={hintRow} role="group" aria-label="Message options" data-status-row data-composer-row data-compact={compact || undefined} className="relative mt-auto flex flex-nowrap items-center gap-1.5 px-3.5 pb-2">
          <div data-lead className="flex shrink-0 items-center gap-1">
            {/* With the chat header hidden, the running tray and the width button live here, before the plus. */}
            <span data-slot="plus" className="contents"><ComposerPlusMemo disabled={blocked} sessionId={sessionId} onAttach={() => fileInput.current?.click()} onTry={projectId && !shell ? tryWays : undefined} /></span>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void att.addFiles(Array.from(e.target.files ?? []), 'drop'); e.target.value = ''; }} />
            <div role="group" aria-label="Chat settings" data-pickers data-slot="mode" className="flex min-w-0 items-center empty:hidden">
              <ModePickerMemo />
            </div>
          </div>
          {shell && hintFits ? <span data-shell-hint className="shrink-0 whitespace-nowrap text-2xs text-muted-foreground">{SHELL_MODE.copy.toolbarHint}</span> : null}
          {shell ? <span data-hint-probe data-text={SHELL_MODE.copy.toolbarHint} aria-hidden className="pointer-events-none invisible absolute whitespace-nowrap text-2xs before:content-[attr(data-text)]" /> : null}
          {/* The right cluster: the ring, the model chip, the mic (its recorder takes the free space) and the send family. Typing mid-turn only changes the right end, so nothing else moves. */}
          <div data-trail data-flip-own className="ml-auto flex min-w-0 shrink items-center gap-1.5">
            {!shell && !compact && !sessionId && text === '' && !working && boxHint ? <span data-composer-hint className="type-meta shrink-0 whitespace-nowrap pe-2 text-subtle-foreground">{boxHint}</span> : null}
            {/* ticket 2057: always in this order: the context ring, account and plan left, agent and model. */}
            <ContextRingMemo sessionId={sessionId} />
            {shell ? null : <AccountChipMemo scope={switcherScope(sessionId, projectId)} />}
            {shell ? null : <PickerWords scope={switcherScope(sessionId, projectId)} modelAnchor={modelChip} />}
            {shell ? null : <span data-slot="mic" className="contents"><DictationButton className="ml-0" box={box} ready={() => { if (searchRef.current) flushSync(endSearch); }} disabled={blocked} onText={(t, caret) => { editText(t); requestAnimationFrame(() => { moveFocus(box.current); box.current?.setSelectionRange(caret, caret); }); }} /></span>}
          {/* The send family, right-anchored. The last slot is ONE round 28 box: Send when idle, Stop while a turn runs (ticket 1177 C2), so nothing moves when a turn starts. */}
          <div data-actions data-slot="send" className="flex shrink-0 items-center gap-1">
            {sendMenuOn ? <DropdownMenu label={SEND_MENU.copy.label} entries={sendMenuEntries} anchorRef={sendAnchor} open={sendMenuOpen} onOpenChange={setSendMenuOpen} openOn="first" align="end" /> : null}
            {shell && working && text.trim() ? (
              <Tooltip label={COMPOSER.shellRunTooltip}>
                <IconButton type="submit" label={COMPOSER.shellRun} shape="round" size="md" variant="primary" className={FAMILY_IN} disabled={blocked || engineDown}><Play /></IconButton>
              </Tooltip>
            ) : null}
            {/* Typing mid-turn: Send fades in to the LEFT of the Stop slot. */}
            {!shell && working && hasContent ? (
              <Tooltip label={engineDown && !cannotWait ? SEND_LATENCY.copy.waiting : sendHoverText}>
                <IconButton type="submit" label={sendLabel} shape="round" size="md" variant="primary" data-testid="composer-send" data-send data-ready data-waits={engineDown || undefined} className={FAMILY_IN} disabled={blocked || cannotWait} {...sendMenuProps}>
                  <ArrowUp />
                </IconButton>
              </Tooltip>
            ) : null}
            {working ? (
              <Tooltip label={stopping ? INTERRUPT.stoppingLabel : STOP_TOOLTIP}>
                <IconButton label={stopping ? INTERRUPT.stoppingLabel : COMPOSER.stop} shape="round" size="md" variant="secondary" data-stop data-stopping={stopping || undefined} aria-busy={stopping || undefined} onClick={() => { if (sessionId) askStop(sessionId); }}>
                  {/* ticket 2014: pressed = the square turns into the loader. A new shape, so the pointer resting on the button cannot hide it. */}
                  {stopping ? <Loader className="size-icon text-current" />
                    : <span data-stop-glyph aria-hidden className="size-[calc(var(--idx-size-spacing)*2.5)] shrink-0 rounded-[calc(var(--idx-size-spacing)*0.5)] bg-current" />}
                  <span data-stop-word>{COMPOSER.stop}</span>
                </IconButton>
              </Tooltip>
            ) : shell ? (
              text.trim() ? (
                <Tooltip label={COMPOSER.shellRunTooltip}>
                  <IconButton type="submit" label={COMPOSER.shellRun} shape="round" size="md" variant="primary" disabled={blocked || engineDown}><Play /></IconButton>
                </Tooltip>
              ) : <span aria-hidden className="size-control shrink-0" />
            ) : (
              <Tooltip label={engineDown && hasContent && !cannotWait ? SEND_LATENCY.copy.waiting : midTurn ? sendHoverText : `Send (${SEND_KEY})`}>
                <IconButton type="submit" label={midTurn ? sendLabel : 'Send'} shape="round" size="md" variant={hasContent ? 'primary' : 'secondary'} data-testid="composer-send" data-send data-ready={hasContent || undefined} data-waits={(engineDown && hasContent) || undefined} className="relative" disabled={blocked || cannotWait || !hasContent} {...(midTurn ? sendMenuProps : {})}>
                  <SlotIcon on><ArrowUp /></SlotIcon><SlotIcon on={false}><Square className="fill-current" /></SlotIcon>
                </IconButton>
              </Tooltip>
            )}
          </div>
          </div>
        </div>
      </div>
        {/* A draft says where it will run, under the box. */}
        {!sessionId && !shell && !coordinator ? <ContextStripMemo /> : null}
        <div className="hidden" data-composer-palette />
      </form>
    </div>
  );
});
