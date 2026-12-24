/**
 * What to do when an agent prints a usage limit. Detection is the sentences the agents actually print
 * (stored transcripts on this Mac, with private text removed, and the vendors' own wording). A bare
 * "rate limit" or HTTP 429 is not a plan limit. Nothing here imports the giant config module.
 *
 * Ticket 1383: Automatic is the default. With no fallback order it only waits for the reset on the same
 * account and carries on (his plan's quota). Switching a person's own subscription accounts happens only from
 * an order he set; a pay per use account is never chosen without a yes. A stored Ask me first stays.
 */

export const LIMIT_CONTINUE = {
  /** Absent means this; a stored 'ask' or 'auto' wins. */
  defaultMode: 'auto' as 'ask' | 'auto',
  modes: ['ask', 'auto'] as const,
  maxSteps: 8,
  /** Same window as the resume-at-reset wait: a reset further out than this is not armed. */
  maxAheadMs: 8 * 24 * 60 * 60 * 1000,
  help: 'Automatic waits for the reset and carries on. Ask me first is a choice.',
  terms:
    "Switching your own subscription accounts on its own may be against that agent's terms. Automatic only switches account from an order you set. A pay per use account is never chosen unless you say yes.",
  label: 'When a limit hits',
  ask: 'Ask me first',
  auto: 'Automatic',
  follow: 'Follow settings',
  section: 'Usage limits',
  projectMode: 'When a limit hits',
  projectOrder: 'Fallback order\u2026',
  orderTitle: 'Fallback order',
  orderEmpty: 'Nothing listed. Automatic waits on this account.',
  orderHint: 'Used when this project is set to automatic. Eight steps at most.',
  addWait: 'Add a wait',
  addAccount: 'Add an account',
  addAgent: 'Add an agent',
  up: 'Up',
  down: 'Down',
  remove: 'Remove',
  save: 'Save',
  cancel: 'Cancel',
  payPerUseMark: 'pay per use',
  /** Agents a chat can be handed to. Shell is not one of them. */
  agents: ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const,
} as const;

export type LimitContinueMode = (typeof LIMIT_CONTINUE.modes)[number];

export type LimitStep =
  | { kind: 'wait' }
  | { kind: 'account'; profileId: string }
  | { kind: 'agent'; agent: string; profileId?: string | undefined };

/**
 * IDX-1499: the agent and its account as one name. An account label that already starts with the agent's name (the default
 * "Gemini", "Grok", "Cursor (your setup)", "Cursor account") is the whole name, so it never reads "Gemini Gemini".
 * IDX-1502: `sep` is what goes between the two when both are said (the model picker uses " · ").
 */
export function agentAccountName(agent: string, account: string, sep = ' '): string {
  const a = agent.trim();
  const acc = account.trim();
  if (!acc) return a;
  if (!a) return acc;
  return accountSaysAgent(a, acc) ? acc : `${a}${sep}${acc}`;
}

/** IDX-1502: true when an account label already starts with its agent's name as a word ("Gemini", "Cursor (your setup)"), not "Grokker". */
export function accountSaysAgent(agent: string, account: string): boolean {
  const a = agent.trim();
  const acc = account.trim();
  if (!a || !acc) return false;
  const lowA = a.toLowerCase();
  const lowAcc = acc.toLowerCase();
  return lowAcc === lowA || (lowAcc.startsWith(lowA) && /[^\p{L}\p{N}]/u.test(acc.charAt(a.length)));
}

export const LIMIT_CONTINUE_COPY = {
  cardTitle: (agent: string, account: string, when?: string, unknown = false): string => {
    // IDX-1328: one short line: who, and when it resets. IDX-1340: when nothing reported a reset, the bar says so once.
    const who = agentAccountName(agent, account);
    return when ? `${who} hit its limit · resets ${when}` : unknown ? `${who} hit its limit · reset time not reported` : `${who} hit its limit`;
  },
  waiting: (when: string): string => `Waiting until ${when}.`,
  continued: (account: string): string => `Continued on ${account}.`,
  handed: (agent: string): string => `Handed to ${agent}.`,
  payPerUse: (name: string): string => `Did not switch to ${name}. It is pay per use.`,
  atLimit: (name: string): string => `Did not switch to ${name}. It is at its limit.`,
  notReady: (name: string): string => `Did not switch to ${name}. It is signed out or not available.`,
  waitingForYou: 'Waiting for you.',
  noTime: 'It did not say when it resets, so this chat cannot wait on its own.',
  /** IDX-1286: no account or agent switch by itself in Run without asking or Auto. Waiting for the reset is allowed (ticket 1914). */
  unattended: 'It will not switch account or agent by itself in Run without asking or Auto.',
  toolStill: 'A tool was still running.',
  noAccount: 'No other account of this agent is ready.',
  noAgent: 'No other agent is ready.',
  worker: (line: string): string => `A worker hit its limit. ${line}`,
  handoffLead: 'The previous chat hit its limit. Continue the same work.',
  handoffTitle: 'Continued after a limit',
  /** Title of an extra-usage notice. Keeps the words the resume path already skips. */
  extraTitle: "You're out of extra usage",
  continueLine: 'Continue',
  sendFailed: 'The message could not be sent.',
} as const;

/** `!limit <key>` on the in-memory agent. `spoken` is false when this Mac had no stored sentence for that agent. */
export const LIMIT_SIM = {
  env: 'IDX_LIMIT_SIM',
  prefix: '!limit',
  working: 'Working on it.',
} as const;

export interface LimitSimLine {
  text: string;
  /** Failure code, when the agent reports the limit that way as well as in words. */
  code?: string;
  /** Emit a tool call and no result, then the sentence. */
  tool?: boolean;
  /** True when the sentence was stored by that agent, or printed in the vendor's own docs. */
  spoken: boolean;
}

/**
 * Exact sentences. Claude lines are from this Mac's stored transcripts (private text removed).
 * Codex, Gemini, Cursor, Kimi, OpenCode and DeepSeek lines are the vendors' own wording or the
 * fixture each adapter already classifies. Grok had no stored spoken sentence here: the shared
 * "Usage limit reached" line is what the failure code already pairs with, and `spoken` is false.
 * "soon" lines exist so a simulated wait finishes in seconds. The resume grace stays the real one.
 */
export const LIMIT_SIM_LINES: Record<string, LimitSimLine> = {
  claude: { text: "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta)", spoken: true },
  'claude tool': { text: "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta)", spoken: true, tool: true },
  'claude fable': { text: "You've hit your Fable limit · resets Dec 11 at 3:30am (Asia/Calcutta). Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.", spoken: true },
  'claude fable soon': { text: "You've hit your Fable limit · resets in 2 seconds", spoken: false },
  'claude notime': { text: "You've hit your session limit", spoken: true },
  'claude soon': { text: "You've hit your session limit · resets in 2 seconds", spoken: false },
  codex: { text: "You've hit your usage limit. Try again in 4 days 2 hours 46 minutes.", spoken: true, code: 'rate_limit' },
  'codex soon': { text: "You've hit your usage limit. Try again in 2 seconds.", spoken: false, code: 'rate_limit' },
  gemini: { text: 'You have exhausted your daily quota on this model. Access resets at 3:57 AM GMT+1.', spoken: true, code: 'quota' },
  cursor: { text: 'Usage limit reached. Add a payment method to continue.', spoken: true, code: 'plan_blocked' },
  grok: { text: 'Usage limit reached', spoken: false, code: 'quota' },
  kimi: { text: 'Rate Limit Reached', spoken: true, code: 'rate_limit' },
  opencode: {
    text: 'Internal error: Payment Required: Insufficient USD or Diem balance to complete request.',
    spoken: true,
    code: 'rate_limit',
  },
  dsh: { text: '402 - Insufficient Balance', spoken: true, code: 'rate_limit' },
};

/**
 * A refusal is one short sentence ("You've hit your weekly limit · resets 3:30pm"). A longer text is prose that talks about limits (an answer,
 * a report, a pasted page), never the agent refusing: it must not stop the chat or leave a "Limit reached" row.
 */
export const LIMIT_SENTENCE = { maxChars: 600 } as const;

/**
 * IDX-1886: what Claude says about a reply before its words are read. The CLI's own error lines come with the model name `cliModel` and,
 * on newer CLIs, an error code; only these codes can be a plan or extra-usage limit. A reply under a real model name is the model talking.
 */
export const LIMIT_REPLY = { cliModel: '<synthetic>', errorCodes: ['rate_limit', 'billing_error', 'unknown'] as readonly string[] } as const;

const SOURCE = /limitStatus|expect\(|\bfunction\b|=>|\.tsx\b|\.ts\b|\bimport |\bfrom ['"]|console\./;
const EXTRA = /out of extra usage|extra usage.{0,40}(covered|overage)|covered by extra usage/i;
const PLAN = [
  /you(?:'|’)ve hit your (?:weekly |session |opus |sonnet |5-hour |individual spend )?limit\b/i,
  /you(?:'|’)?(?:ve| have) hit your usage limit\b/i,
  /usage limit reached\b/i,
  /(?:5-hour|weekly|session|opus|sonnet) limit reached\b/i,
  /exhausted your (?:available usage budget|daily quota)/i,
  /quota exceeded\b/i,
  /resource exhausted\.\s*please try again later/i,
  /rate limit reached\b/i,
  /insufficient (?:usd or diem )?balance\b/i,
  /payment required\b/i,
  /add a payment method to continue/i,
];

/**
 * ticket 1661: a cap on ONE model of an account ("You've hit your Fable limit", "weekly Opus limit reached"). The other models of the same
 * account still answer. Any model name counts; the generic window words are not model names.
 */
const MODEL_LIMIT = [
  /you(?:'|’)?(?:ve| have) hit your (?:weekly |7-day )?([A-Za-z][\w.-]*(?: \d[\w.]*)?) limit\b/i,
  /\bweekly ([A-Za-z][\w.-]*(?: \d[\w.]*)?) limit (?:reached|hit|exceeded)\b/i,
];
/** The notice title the host writes for it ("Fable limit reached"). Read only on a stored title, never on an agent's prose. */
const MODEL_TITLE = /^\s*([A-Za-z][\w.-]*(?: \d[\w.]*)?) limit reached\b/i;
const NOT_A_MODEL = new Set(['usage', 'session', 'weekly', 'daily', 'hourly', 'monthly', 'extra', 'rate', 'spend', 'individual', 'plan', 'token', 'tokens', 'the', 'a', 'your']);

/** The model a limit sentence names, as written ("Fable"), or undefined for a whole-account limit. */
export function modelLimitOf(text: string): string | undefined {
  for (const re of MODEL_LIMIT) {
    const m = re.exec(text);
    const name = m?.[1]?.trim();
    if (name && !NOT_A_MODEL.has(name.split(' ')[0]!.toLowerCase())) return name;
  }
  return undefined;
}

/** The model a stored limit notice names: its sentence, else its title ("Fable limit reached"). */
export function modelLimitOfNotice(title: string, detail?: string): string | undefined {
  const fromText = modelLimitOf(`${title}\n${detail ?? ''}`);
  if (fromText) return fromText;
  const name = MODEL_TITLE.exec(title)?.[1]?.trim();
  return name && !NOT_A_MODEL.has(name.split(' ')[0]!.toLowerCase()) ? name : undefined;
}

/** The lowercase family word a model limit is matched on ("Opus 4" -> "opus"): a substring of the model's id or name. */
export const modelScopeKey = (model: string): string => model.trim().split(/\s+/)[0]!.toLowerCase();

export interface LimitPhrase {
  kind: 'plan' | 'extra';
  /** ticket 1661: set when the sentence names one model ("Fable"): only that model is capped. */
  model?: string;
  /** Epoch ms the sentence itself states. Absent when it states none. Never invented. */
  resetsAt?: number;
  excerpt: string;
}

/** Drop lines that are source, a stack, or too long to be an agent sentence. */
function spokenLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0 && line.length <= 400 && !SOURCE.test(line))
    .join('\n')
    .trim();
}

const UNIT_MS: Record<string, number> = {
  second: 1000,
  seconds: 1000,
  minute: 60_000,
  minutes: 60_000,
  hour: 3_600_000,
  hours: 3_600_000,
  day: 86_400_000,
  days: 86_400_000,
};

function clock(hour: number, minute: number, ap: string): { h: number; m: number } | undefined {
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return undefined;
  const pm = ap.toLowerCase() === 'pm';
  const h = hour === 12 ? (pm ? 12 : 0) : pm ? hour + 12 : hour;
  return { h, m: minute };
}

function nextLocal(now: number, h: number, m: number): number {
  const d = new Date(now);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0).getTime();
  if (at > now) return at;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h, m, 0, 0).getTime();
}

function nextWeekday(now: number, day: number, h: number, m: number): number {
  const d = new Date(now);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
  const delta = (day - at.getDay() + 7) % 7;
  at.setDate(at.getDate() + delta);
  if (at.getTime() <= now) at.setDate(at.getDate() + 7);
  return at.getTime();
}

/** Numeric GMT offset only. A parenthetical zone name is display, and the clock is read as local. */
function nextGmt(now: number, h: number, m: number, offsetMin: number): number {
  const d = new Date(now);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - offsetMin * 60_000;
  if (at <= now) at += 86_400_000;
  return at;
}

/**
 * The reset the sentence states, or undefined when it states none (or the date does not parse).
 * A clock with no date is the next time that clock comes around. An absolute date is that date,
 * even when it is already past: the caller decides it cannot be waited on. Nothing is invented.
 */
export function parseLimitReset(text: string, now: number): number | undefined {
  const rel = text.match(/(?:resets|try again)\s+in\s+((?:\d+\s*(?:seconds?|minutes?|hours?|days?)\s*){1,6})/i);
  if (rel?.[1]) {
    let ms = 0;
    for (const part of rel[1].matchAll(/(\d+)\s*(seconds?|minutes?|hours?|days?)/gi)) {
      ms += Number(part[1]) * (UNIT_MS[part[2]!.toLowerCase()] ?? 0);
    }
    return ms > 0 ? now + ms : undefined;
  }
  const abs = text.match(/try again at\s+([A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,\s*\d{4},?\s+\d{1,2}:\d{2}\s*(?:AM|PM|am|pm))/i);
  if (abs?.[1]) {
    const cleaned = abs[1].replace(/(\d)(?:st|nd|rd|th)/i, '$1');
    const parsed = Date.parse(cleaned);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  const gmt = text.match(/(?:access\s+)?resets\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s+GMT\s*([+-])\s*(\d{1,2})(?::(\d{2}))?/i);
  if (gmt) {
    const c = clock(Number(gmt[1]), gmt[2] ? Number(gmt[2]) : 0, gmt[3]!);
    if (!c) return undefined;
    const sign = gmt[4] === '-' ? -1 : 1;
    const offset = sign * (Number(gmt[5]) * 60 + (gmt[6] ? Number(gmt[6]) : 0));
    return nextGmt(now, c.h, c.m, offset);
  }
  // ticket 1661: "resets Dec 11 at 3:30am (Asia/Calcutta)": a date and a clock. The zone name is display; the clock reads as local.
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const md = text.match(/resets\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (md) {
    const c = clock(Number(md[3]), md[4] ? Number(md[4]) : 0, md[5]!);
    const month = MONTHS.indexOf(md[1]!.toLowerCase());
    if (!c || month < 0) return undefined;
    const year = new Date(now).getFullYear();
    let at = new Date(year, month, Number(md[2]), c.h, c.m, 0, 0).getTime();
    if (at < now - 36 * 3_600_000) at = new Date(year + 1, month, Number(md[2]), c.h, c.m, 0, 0).getTime();
    return at;
  }
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const wd = text.match(/resets\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (wd) {
    const c = clock(Number(wd[2]), wd[3] ? Number(wd[3]) : 0, wd[4]!);
    const day = DAYS.indexOf(wd[1]!.slice(0, 3).toLowerCase());
    if (!c || day < 0) return undefined;
    return nextWeekday(now, day, c.h, c.m);
  }
  const local = text.match(/(?:limit\s+)?resets(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (local) {
    const c = clock(Number(local[1]), local[2] ? Number(local[2]) : 0, local[3]!);
    if (!c) return undefined;
    return nextLocal(now, c.h, c.m);
  }
  return undefined;
}

/** A reset the wait can arm: in the future, and not more than eight days out. */
export function usableReset(at: number | undefined, now: number): number | undefined {
  if (at === undefined || !Number.isFinite(at)) return undefined;
  const wait = at - now;
  if (wait <= 0 || wait > LIMIT_CONTINUE.maxAheadMs) return undefined;
  return at;
}

/** A plan-limit sentence, an extra-usage sentence, or null. `now` is only for the reset clock. */
export function detectLimitMessage(text: string, now: number): LimitPhrase | null {
  if (text.trim().length > LIMIT_SENTENCE.maxChars) return null;
  const body = spokenLines(text);
  if (!body) return null;
  const excerpt = body.length > 300 ? body.slice(0, 300) : body;
  if (EXTRA.test(body)) {
    const resetsAt = parseLimitReset(body, now);
    return { kind: 'extra', excerpt, ...(resetsAt !== undefined ? { resetsAt } : {}) };
  }
  const model = modelLimitOf(body);
  if (!model && !PLAN.some((re) => re.test(body))) return null;
  const resetsAt = parseLimitReset(body, now);
  return { kind: 'plan', excerpt, ...(model ? { model } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}) };
}

export interface LimitAccount {
  id: string;
  label: string;
  /** Agent id (`claude`, `gemini`, …). Antigravity is its own id and is never an automatic target. */
  agent: string;
  metered: boolean;
  antigravity: boolean;
  /** Signed out, refused, switched off or not installed. */
  unusable?: boolean | undefined;
  /** The account's own reading says it has no room now. */
  atLimit?: boolean | undefined;
}

export interface ResolveLimitInput {
  mode: LimitContinueMode;
  /** Run without asking, or Auto: the chat only waits on its own account; it never switches account or agent by itself. */
  unattended: boolean;
  /** An automatic order always ends with a wait on this same account. */
  order: readonly LimitStep[];
  resetsAt?: number | undefined;
  now: number;
  currentProfileId: string;
  currentAgent: string;
  accounts: readonly LimitAccount[];
}

export interface LimitDecision {
  action: 'ask' | 'wait' | 'account' | 'agent';
  profileId?: string;
  agent?: string;
  resetsAt?: number;
  /** Plain sentences, in order. The last one on an ask is "Waiting for you." */
  notes: string[];
}

function ask(notes: string[]): LimitDecision {
  if (!notes.includes(LIMIT_CONTINUE_COPY.waitingForYou)) notes.push(LIMIT_CONTINUE_COPY.waitingForYou);
  return { action: 'ask', notes };
}

function accountNote(id: string, input: ResolveLimitInput, sameAgent: boolean): string | null | undefined {
  const a = input.accounts.find((x) => x.id === id);
  if (!a || a.antigravity || (sameAgent && a.agent !== input.currentAgent) || a.id === input.currentProfileId) return '';
  if (a.metered) return LIMIT_CONTINUE_COPY.payPerUse(a.label);
  if (a.unusable) return LIMIT_CONTINUE_COPY.notReady(a.label);
  if (a.atLimit) return LIMIT_CONTINUE_COPY.atLimit(a.label);
  return null;
}

function pickAgent(step: Extract<LimitStep, { kind: 'agent' }>, input: ResolveLimitInput): LimitAccount | string {
  if (!LIMIT_CONTINUE.agents.includes(step.agent as (typeof LIMIT_CONTINUE.agents)[number])) return LIMIT_CONTINUE_COPY.noAgent;
  if (step.profileId) {
    const why = accountNote(step.profileId, input, false);
    if (why === null) return input.accounts.find((x) => x.id === step.profileId)!;
    if (why) return why;
    return LIMIT_CONTINUE_COPY.noAgent;
  }
  const others = input.accounts.filter((a) => a.agent === step.agent && !a.antigravity && a.id !== input.currentProfileId);
  const free = others.find((a) => accountNote(a.id, input, false) === null);
  if (free) return free;
  const why = others[0] ? accountNote((others.find((a) => !a.metered) ?? others[0]).id, input, false) : null;
  return why || LIMIT_CONTINUE_COPY.noAgent;
}

/** One decision. A wait on this account is always the last step, and the only one in Run without asking or Auto. */
export function resolveLimitAction(input: ResolveLimitInput): LimitDecision {
  const notes: string[] = [];
  if (input.mode !== 'auto') return ask(notes);
  const order = input.order.slice(0, LIMIT_CONTINUE.maxSteps);
  if (input.unattended && order.some((x) => x.kind !== 'wait')) notes.push(LIMIT_CONTINUE_COPY.unattended);
  const steps: LimitStep[] = input.unattended ? [] : [...order];
  if (!steps.some((x) => x.kind === 'wait')) steps.push({ kind: 'wait' });
  const reset = usableReset(input.resetsAt, input.now);
  for (const step of steps) {
    if (step.kind === 'wait') {
      if (reset !== undefined) return { action: 'wait', resetsAt: reset, notes };
      notes.push(LIMIT_CONTINUE_COPY.noTime);
      continue;
    }
    if (step.kind === 'account') {
      const why = accountNote(step.profileId, input, true);
      if (why === null) return { action: 'account', profileId: step.profileId, notes };
      if (why) notes.push(why);
      else if (step.profileId !== input.currentProfileId && !notes.includes(LIMIT_CONTINUE_COPY.noAccount)) notes.push(LIMIT_CONTINUE_COPY.noAccount);
      continue;
    }
    const picked = pickAgent(step, input);
    if (typeof picked === 'string') {
      notes.push(picked);
      continue;
    }
    return { action: 'agent', agent: step.agent, profileId: picked.id, notes };
  }
  return ask(notes);
}

/** A short local clock for a history line ("3:30pm"). */
export function limitWhenLabel(at: number): string {
  const d = new Date(at);
  const h = d.getHours();
  const hour = h % 12 || 12;
  const min = d.getMinutes();
  const ap = h < 12 ? 'am' : 'pm';
  return min === 0 ? `${hour}${ap}` : `${hour}:${String(min).padStart(2, '0')}${ap}`;
}
