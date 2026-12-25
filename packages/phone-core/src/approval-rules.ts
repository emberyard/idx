import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { friendlyRpc, isReachabilityError } from './thread.ts';
import { NEEDS_YOU, PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_USAGE } from '@idx/protocol/config';
import { limitFigureText, limitResetText } from '@idx/protocol/limit-view';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { APPROVAL_CARD, APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import type { Risk } from './chatv2.ts';

/**
 * The one rule for Allow on the phone (lists, chat card, Answer sheet): Allow is offered only where the whole command, path or
 * address is on the screen. Where it is not, the control says Review and opens the full request, whatever the tier. Deny is one tap
 * everywhere and is not decided here.
 *   high, or not whole -> 'review'  opens the full request; Allow there is the second step
 *   low                -> 'undo'    sends after the 5 s Undo
 *   medium             -> 'send'    at once
 * IDX-1343 (owner, 23 Nov): no hold, and no more steps than the Mac.
 */
export type AllowStep = 'undo' | 'send' | 'review';
export function allowStep(tier: 'low' | 'medium' | 'high', commandWhole: boolean): AllowStep {
  if (tier === 'high' || !commandWhole) return 'review';
  return tier === 'low' ? 'undo' : 'send';
}

/**
 * Nothing of a request is scrolled out of its card: both heights are measured and the content is no taller than the room it has.
 * Until then the answer is no: nobody has seen it.
 */
export function fitsInView(contentHeight: number | null, viewHeight: number | null): boolean {
  return contentHeight !== null && viewHeight !== null && viewHeight > 0 && contentHeight <= viewHeight + 1;
}

/** IDX-1343: Always allow is one visible tap next to Allow when the Mac offers it, never for High (the Mac's rule). */
export function alwaysAllowOffered(p: { allowAlways?: boolean | undefined }, tier: 'low' | 'medium' | 'high'): boolean {
  return !!p.allowAlways && tier !== 'high';
}

export type ButtonEmphasis = 'secondary' | 'primary';
export type ButtonSide = 'left' | 'right';

export interface ApprovalButton {
  side: ButtonSide;
  emphasis: ButtonEmphasis;
  /** What the control does. High is Review, then one tap on Allow in the Review sheet (IDX-1343). */
  action: 'deny' | 'allow' | 'review' | 'keepPlanning' | 'approvePlan';
}

/**
 * IDX-1185 PH-03 / PH-18: Deny (or Keep planning) is the secondary control on the left.
 * Allow, Review, or Approve plan is the primary control on the right, for every risk.
 */
export function approvalButtons(kind: Risk | 'plan'): readonly [ApprovalButton, ApprovalButton] {
  if (kind === 'plan') {
    return [
      { side: 'left', emphasis: 'secondary', action: 'keepPlanning' },
      { side: 'right', emphasis: 'primary', action: 'approvePlan' },
    ];
  }
  return [
    { side: 'left', emphasis: 'secondary', action: 'deny' },
    { side: 'right', emphasis: 'primary', action: kind === 'high' ? 'review' : 'allow' },
  ];
}

/** IDX-1185 PH-21: the undo row. The count is whole seconds, tabular at the call site. */
export function allowingRow(seconds: number): { line: string; undo: string; runNow: string } {
  const s = Math.max(0, Math.ceil(seconds));
  return { line: APPROVAL_FLOW.copy.allowing(s), undo: APPROVAL_FLOW.copy.undo, runNow: APPROVAL_FLOW.copy.sendNow };
}

/** IDX-1185 PH-20: the deny message the host already accepts (`session.answerPermission` `message`). */
export function denyNoteMessage(note: string): string {
  const text = note.trim();
  if (!text) return PERMISSION_ANSWER.denyDefault;
  const body = `${PERMISSION_ANSWER.denyReasonPrefix}\n${text}`;
  return body.length > PERMISSION_ANSWER.messageMaxChars ? body.slice(0, PERMISSION_ANSWER.messageMaxChars) : body;
}

export interface QuestionChoice {
  question: string;
  /** True when the question allows more than one option. */
  multi: boolean;
  picked: readonly string[];
  /** Free text from "Other answer". Empty when unused. */
  other: string;
}

export type QuestionAnswer =
  | { ok: true; decision: 'allow'; answers: Record<string, string | string[]> }
  | { ok: false; reason: 'empty' | 'single-many' | 'blank-question' };

/**
 * IDX-1185 PH-17: one payload for a question card (multi-select and free text).
 * Keys are the question text, matching `session.answerPermission` `answers`.
 * Sends nothing by itself. An empty question is refused.
 */
export function answerQuestion(choices: readonly QuestionChoice[]): QuestionAnswer {
  const answers: Record<string, string | string[]> = {};
  for (const choice of choices) {
    const question = choice.question.trim();
    if (!question) return { ok: false, reason: 'blank-question' };
    const other = choice.other.trim();
    const picked = choice.picked.map((label) => label.trim()).filter((label) => label !== '');
    if (choice.multi) {
      const labels = other ? [...picked.filter((label) => label !== other), other] : picked;
      if (labels.length === 0) return { ok: false, reason: 'empty' };
      answers[question] = labels;
    } else if (other) {
      answers[question] = other;
    } else if (picked.length === 1) {
      answers[question] = picked[0]!;
    } else if (picked.length === 0) {
      return { ok: false, reason: 'empty' };
    } else {
      return { ok: false, reason: 'single-many' };
    }
  }
  if (Object.keys(answers).length === 0) return { ok: false, reason: 'empty' };
  return { ok: true, decision: 'allow', answers };
}

export interface BatchCandidate {
  requestId: string;
  sessionId: string;
  risk: Risk;
}

/** How many wrapped lines an inbox card shows before the command counts as cut off. */
export const INBOX_COMMAND_LINES = 3;
/** Columns that fit the command on the narrowest phone, so a card does not offer Allow on a line that will end in an ellipsis. */
export const INBOX_COMMAND_CHARS = 36;

/** Wrapped line count at a fixed column width. */
export function wrappedCommandLines(text: string, chars: number): number {
  const width = Math.max(1, chars);
  return text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0);
}

/** True when an inbox card would cut this command. One-tap Allow is not allowed on that card. */
export function commandClippedOnCard(text: string, chars: number = INBOX_COMMAND_CHARS, lines: number = INBOX_COMMAND_LINES): boolean {
  return wrappedCommandLines(text, chars) > lines;
}

/**
 * The card's own text layout is the truth about a cut command: the number of lines the command needs at the card's real width and
 * text size (word wrap, long paths and Dynamic Type included). Until the card has measured, the answer is "cut", so no one-tap Allow
 * is offered on a command nobody has seen whole.
 */
export function commandCutByLayout(neededLines: number | null, shownLines: number): boolean {
  if (neededLines === null || !Number.isFinite(neededLines)) return true;
  return neededLines > shownLines;
}

/**
 * Ticket 2020: the command as a narrow screen draws it: a word no longer than a line never breaks inside ("./build" stays whole). Drawing only:
 * what is copied or answered is always the command itself. A longer word is left to break where it must.
 */
export function unbrokenWords(text: string, chars: number = INBOX_COMMAND_CHARS): string {
  return text.replace(/\S+/g, (word) => (word.length > chars ? word : Array.from(word).join('\u2060')));
}

/** IDX-1185 PH-19: only low-risk tool approvals go in Allow all. Medium and high stay on their own cards. */
export function lowRiskBatch(items: readonly BatchCandidate[]): AllowSendLike[] {
  return items.filter((item) => item.risk === 'low').map(({ requestId, sessionId }) => ({ requestId, sessionId }));
}

interface AllowSendLike { requestId: string; sessionId: string }

/** IDX-1185 PH-54: "1 needs you" / "2 need you". The same words as `NEEDS_YOU.count`. */
export function needsYouCount(n: number): string {
  return NEEDS_YOU.count(n);
}

/** IDX-1185 PH-34: both phones say how much is used, and when the window resets. A missing figure stays "Unknown". */
export function usageUsedLine(percent: number | null): string {
  // IDX-1529: the desktop's one figure text (`limit-view`); only "Unknown" stays the phone's own word.
  return percent === null ? PHONE_USAGE.copy.unknown : limitFigureText({ used: percent, reached: false }, true);
}

/**
 * IDX-1529: a limit's reset on the phone is the desktop's one form (`limitResetText`): "Resets in 45 min" when within 3 hours, else
 * "Resets Tomorrow 03:30" / "Resets Fri 03:30". Null when unknown or already past.
 */
export function usageResetLine(resetsAt: number | null, now = Date.now()): string | null {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return null;
  const when = limitResetText(resetsAt, now);
  return when ? LIMIT_VIEW.copy.resets(when) : null;
}

/**
 * IDX-1259 polish: the time left in at most two units, never a zero part: "3 d", "3 d 4 h", "1 h", "3 h 20 m", "25 m".
 * The second unit shows only when it is not zero.
 */
export function timeLeftWords(mins: number): string {
  const m = Math.max(1, Math.round(mins));
  const days = Math.floor(m / (24 * 60));
  const hours = Math.floor((m % (24 * 60)) / 60);
  const rest = m % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} m` : `${hours} h`;
  return `${rest} m`;
}

/** The same reset words as `usageResetLine` (kept for callers of the IDX-1256 name; one form only, IDX-1529). */
export const usageResetIn = usageResetLine;

export type AnswerFailure = 'unreached' | 'answered' | 'refused';

/**
 * Why `session.answerPermission` failed. `unreached`: the answer may not have arrived (offline, socket, timeout), so it is kept
 * and can be sent again. `answered`: the Mac got there first or the request is gone, so the card goes away. `refused`: the Mac
 * said no for another reason; the card stays and shows that reason.
 */
export function answerFailure(raw: string): AnswerFailure {
  const hay = raw.toLowerCase();
  if (PHONE_WEB.answeredMarks.some((m) => hay.includes(m))) return 'answered';
  if (isReachabilityError(raw) || PHONE_WEB.unreachedMarks.some((m) => hay.includes(m))) return 'unreached';
  // A refusal the phone has a sentence for (not paired, not allowed) is the Mac's answer. Anything it cannot read is treated as not delivered: keeping the answer is safe, because sending it again is refused as "already answered" if it did arrive.
  return friendlyRpc(raw).text === PHONE_CHAT_V2.copy.errorGeneric ? 'unreached' : 'refused';
}

const T = APPROVAL_CARD.copy.titles;
/** Titles of commands that run in the project itself. Cloud, account, install, delete-outside and the rest name no project. */
const PROJECT_TITLES = new Set<string>([T.tests, T.lint, T.types, T.build, T.dev, T.program, T.command, T.gitLook, T.gitCommit, T.gitStage, T.gitSwitch,
  T.gitPush, T.forcePush, T.gitPull, T.gitRewrite, T.gitApply, T.discard, T.gitClean, T.deleteBranch, T.createFolder, T.copy, T.move, T.write,
  T.deleteFile, T.deleteFiles, T.deleteBuild, T.deleteFolders]);
/** A path that may lead out of the project, a variable, or a flag that acts on the whole Mac: where it happens is not known. */
const MAY_LEAVE = /(^|[\s=<>'"(:])(\/(?!dev\/null)|~)|(^|[\s=<>'"(:/])\.\.(?![^\s/'";&|)])|\$|(^|\s)(-g|--global|--system)(\s|=|$)|(^|[;&|\n]\s*)cd\s*($|[;&|\n])/;
/** "Run the {name} script", whatever the name. */
const [SCRIPT_HEAD, SCRIPT_TAIL] = T.script('\u0000').split('\u0000') as [string, string];

/** "Run a script in marketing-site": the project is named only for a shell command that stays in it; else the title stands alone. */
export function titleInPlace(title: string, command: string | null, place: string | undefined): string {
  if (!place || command === null || MAY_LEAVE.test(command)) return title;
  return PROJECT_TITLES.has(title) || (title.startsWith(SCRIPT_HEAD) && title.endsWith(SCRIPT_TAIL)) ? T.inPlace(title, place) : title;
}
