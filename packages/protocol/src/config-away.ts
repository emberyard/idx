/**
 * IDX-742: Autonomous by default, and "Answer for me when away". Everything about the two lives here: the plain words, the timing,
 * and the words that make a question critical (money, destructive, secrets, publishing), which are never answered for the person.
 * Its own file, not config.ts, so other work on config does not collide. Browser-safe: no node built-ins.
 */
import { PRODUCT_NAME, permissionModeInfo } from './config.js';

export const AWAY_ANSWER = {
  /** Old Labs id. Retired (IDX-786): Trust ▸ Answer for me is the only switch. Kept so stored rows still match. */
  labId: 'approvals.away-answer',
  /** Minutes a non-critical question or plan waits for the person while they are away, before IDX picks its recommended option. */
  defaultMinutes: 3,
  /** 0 = Wait for me. IDX never answers. */
  offMinutes: 0,
  /** A paired phone with a question on its screen reads the chat this often, so the wait starts again (under the shortest choice above). */
  phoneLookMs: 30_000,
  minuteMs: 60_000,
  minMinutes: 0.05,
  maxMinutes: 120,
  /** Choices in Settings ▸ Safety (minutes). */
  minuteChoices: [1, 2, 3, 5, 10, 15, 30] as readonly number[],
  /** The Trust row “Answer questions and plans for me”: Wait, or these minute waits. */
  unansweredMinutes: [1, 5, 15] as readonly number[],
  /** Away = the Mac was idle this long, or locked or asleep, or no IDX window is in front. */
  idleMs: 60_000,
  /** A presence report older than this is not trusted (the focus reports decide alone). */
  presenceStaleMs: 90_000,
  /** While the person is still around when the time is up, look again this often. */
  recheckMs: 15_000,
  /** The tool names that are questions / plans (the SDK's own names). */
  questionTool: 'AskUserQuestion',
  planTool: 'ExitPlanMode',
  /** A question whose text or options match any of these is critical (destructive, money, secrets, going public) and waits for the person. */
  criticalWords: [
    'delete', 'remove', 'drop', 'destroy', 'wipe', 'erase', 'purge', 'truncate', 'reset --hard', 'force', 'overwrite', 'rm -rf', 'irreversible', 'permanent',
    'deploy', 'publish', 'release', 'production', 'prod', 'ship it', 'go live', 'send email', 'send the email', 'post to', 'tweet', 'announce',
    'pay', 'payment', 'purchase', 'buy', 'billing', 'charge', 'credit', 'spend', 'cost', 'invoice', 'subscribe', 'upgrade plan', 'gpu', 'paid',
    'secret', 'token', 'password', 'credential', 'api key', 'private key', 'ssh key', '.env',
  ] as readonly string[],
  /** The plan modes IDX may approve into. A chat already in one of these keeps it; otherwise Accept edits (never Auto, never Bypass from Plan). */
  planKeepModes: ['ask', 'accept-edits', 'auto', 'bypass'] as readonly string[],
  planFallbackMode: 'accept-edits',
  planModeLabels: { ask: 'Ask first', 'accept-edits': 'Allow edits', auto: 'Auto', bypass: 'Run without asking' } as Readonly<Record<string, string>>,
  /** `Recommended` in an option's label marks the agent's own pick. Finding 24: never used to choose (see `recommendedOption`). */
  recommendedPattern: /\(?\brecommended\b\)?/i,
  /** id prefix of the note rows in the chat. */
  noticePrefix: 'away-chose:',
  copy: {
    labName: 'Answer for me when away',
    minutesLabel: 'Answer for me',
    waitLabel: 'Wait for me',
    minutesHelp: `When you are away, a simple agent question is answered by ${PRODUCT_NAME} after this long with its first option. Plans always wait for you, and so do anything on the held list, money, secrets and open questions. Wait for me means it never answers.`,
    /** The Trust row “Answer questions and plans for me”: the choices. */
    waitChoice: 'Wait',
    afterChoice: (m: number): string => `After ${m} min`,
    minutesText: (m: number) => (m < 1 ? `${Math.round(m * 60)} s` : `${m} min`),
    reset: 'Reset',
    note: (what: string) => `${PRODUCT_NAME} chose "${what}" because you were away`,
    noteReason: 'First option. It answered once your wait passed the time in Settings ▸ Safety.',
    change: 'Change',
    changeDraft: (what: string) => `About the choice ${PRODUCT_NAME} made while I was away ("${what}"): I want to change it. Instead, please `,
    diagnostics: 'Chose for you (away)',
    // ticket 755: the offer uses the mode word. There is no fourth name.
    offerTitle: `Start new chats in ${permissionModeInfo('bypass').label}?`,
    // IDX-916: Bypass never stops to ask (a kind is held only when the person sets it to Hold and ask); the offer says so.
    offerBody: `${permissionModeInfo('bypass').label} never stops to ask. If a chat does something risky, ${PRODUCT_NAME} tells you after. It also answers simple agent questions when you are away.`,
    offerYes: 'Yes',
    offerNo: 'Not now',
    autonomousLabel: permissionModeInfo('bypass').label,
    autonomousHint: 'Never stops to ask',
    autonomousSummary: 'Risky steps run and you are told after. You can hold any kind below.',
  },
} as const;

export type AwayKind = 'critical' | 'choice' | 'plan' | 'none';

export interface AwayPermissionLike { tool: string; input: unknown; isQuestion?: boolean | undefined; elicitation?: unknown }
export interface AwayQuestion { question: string; options: string[]; multi: boolean }

const asRecord = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** The questions of an AskUserQuestion request, tolerant of shape. A question with no options has `options: []`. */
export function awayQuestions(input: unknown): AwayQuestion[] {
  const qs = asRecord(input).questions;
  if (!Array.isArray(qs)) return [];
  return qs.map((q) => {
    const r = asRecord(q);
    const options = Array.isArray(r.options) ? r.options.map((o) => (typeof o === 'string' ? o : typeof asRecord(o).label === 'string' ? asRecord(o).label as string : '')).filter((l) => l.trim() !== '') : [];
    return { question: typeof r.question === 'string' ? r.question : '', options, multi: r.multiSelect === true };
  });
}

/** The words of a question and all its options, lower-cased, for the critical-word screen. */
function wordsOf(input: unknown): string {
  const r = asRecord(input);
  const qs = Array.isArray(r.questions) ? r.questions : [];
  const parts: string[] = [];
  for (const q of qs) {
    const o = asRecord(q);
    for (const k of ['question', 'header']) if (typeof o[k] === 'string') parts.push(o[k] as string);
    if (Array.isArray(o.options)) for (const op of o.options) { const x = asRecord(op); if (typeof op === 'string') parts.push(op); if (typeof x.label === 'string') parts.push(x.label); if (typeof x.description === 'string') parts.push(x.description); }
  }
  return parts.join('\n').toLowerCase();
}

const wordRe = (w: string): RegExp => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
const CRITICAL_RES = AWAY_ANSWER.criticalWords.map(wordRe);
/** True when the text names something destructive, costly, secret or public. */
export function mentionsCritical(text: string): boolean { return CRITICAL_RES.some((re) => re.test(text)); }

/**
 * What a waiting request is to the away rule. `choice` = a question every part of which has options and says nothing critical;
 * `plan` = a plan approval; `critical` = anything else that waits (a tool approval, a held request, an elicitation form, a question
 * about money / deletes / secrets, a free-text question); `none` = not a waiting request for the person.
 */
export function classifyWaiting(p: AwayPermissionLike): AwayKind {
  if (p.elicitation !== undefined) return 'critical';
  if (p.tool === AWAY_ANSWER.planTool) return mentionsCritical(wordsOf({ questions: [{ question: String(asRecord(p.input).plan ?? '').slice(0, 4000) }] })) ? 'critical' : 'plan';
  if (p.tool === AWAY_ANSWER.questionTool || p.isQuestion === true) {
    const qs = awayQuestions(p.input);
    if (qs.length === 0 || qs.some((q) => q.options.length === 0)) return 'critical';
    return mentionsCritical(wordsOf(p.input)) ? 'critical' : 'choice';
  }
  return 'critical';
}

/**
 * The option IDX would pick: the first one. Security review 22 Nov, finding 24: the agent writes the options, so a "Recommended" in a
 * label is the agent voting for itself and is ignored; the pick never depends on words the agent chose to steer it.
 */
export function recommendedOption(q: AwayQuestion): string {
  return q.options[0]!;
}

/** The answers map of an AskUserQuestion (question text -> label, labels for multi-select) and a short phrase for the note. */
export function awayAnswers(input: unknown): { answers: Record<string, string | string[]>; what: string } | null {
  const qs = awayQuestions(input);
  if (qs.length === 0 || qs.some((q) => q.options.length === 0)) return null;
  const answers: Record<string, string | string[]> = {};
  const whats: string[] = [];
  for (const q of qs) {
    const pick = recommendedOption(q);
    answers[q.question] = q.multi ? [pick] : pick;
    whats.push(pick);
  }
  return { answers, what: whats.join(' · ') };
}

/** The mode a plan approval takes: the chat's own when it is one a plan may switch to, else Accept edits. */
export function awayPlanMode(chatMode: string): { mode: string; what: string } {
  const mode = (AWAY_ANSWER.planKeepModes as readonly string[]).includes(chatMode) ? chatMode : AWAY_ANSWER.planFallbackMode;
  return { mode, what: `Approve the plan (${AWAY_ANSWER.planModeLabels[mode] ?? mode})` };
}

export interface AwayPresence { idleMs: number; locked: boolean; asleep: boolean; appFocused: boolean; at: number }

/** Is the person away? Presence (idle, locked, asleep, no window in front) when it is fresh, else the focus reports alone. */
export function isAway(args: { presence: AwayPresence | null; windowFocused: boolean; now: number }): boolean {
  const { presence: p, windowFocused, now } = args;
  if (p !== null && now - p.at <= AWAY_ANSWER.presenceStaleMs) {
    if (p.locked || p.asleep) return true;
    if (p.idleMs >= AWAY_ANSWER.idleMs) return true;
    return !p.appFocused && !windowFocused;
  }
  return !windowFocused;
}
