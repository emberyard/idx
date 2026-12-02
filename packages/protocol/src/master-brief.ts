import { MASTER_FRESH as F, type FreshBlock, type FreshReason } from './config-master-memory.js';

/**
 * IDX-1608: the two pure rules behind a coordinator's fresh start. No model, no clock, no store: everything comes in as an argument, so the
 * same input always gives the same answer.
 *
 * `freshVerdict` says whether a coordinator chat starts a new conversation now (and why not, when it does not).
 * `buildBrief` writes the text the new conversation is handed, from rows the app already stores.
 */

export interface FreshInput {
  /** Labs `master.fresh` is on. */
  enabled: boolean;
  /** The chat's agent (`claude`, ...). Only `MASTER_FRESH.kinds` can take a fresh conversation inside the same chat. */
  kind: string;
  /** Context window use as 0..1, from the agent's own report. Null = not reported (an automatic start never guesses). */
  share: number | null;
  now: number;
  /** When the chat last had any activity (ms). Null = unknown. */
  lastActivityAt: number | null;
  /** A turn is running, or the chat waits on something (never switch in the middle). */
  working: boolean;
  /** A request of this chat itself is open (an approval or a question card). */
  requestOpen: boolean;
  /** A Worker of this coordinator waits on the person (its question is shown in this chat). */
  workerWaiting: boolean;
  /** The person asked for it (Start fresh now). */
  manual: boolean;
}

export type FreshVerdict = { fresh: true; reason: FreshReason } | { fresh: false; why: FreshBlock };

export function freshVerdict(i: FreshInput): FreshVerdict {
  if (!i.enabled) return { fresh: false, why: 'off' };
  if (!F.kinds.includes(i.kind)) return { fresh: false, why: 'agent' };
  if (i.working) return { fresh: false, why: 'turn' };
  if (i.requestOpen || i.workerWaiting) return { fresh: false, why: 'question' };
  if (i.manual) return { fresh: true, reason: 'manual' };
  if (i.share === null || !Number.isFinite(i.share)) return { fresh: false, why: 'below' };
  if (i.share >= F.contextShare) return { fresh: true, reason: 'share' };
  if (i.lastActivityAt !== null && i.now - i.lastActivityAt > F.idleMs && i.share > F.idleShare) return { fresh: true, reason: 'idle' };
  return { fresh: false, why: 'below' };
}

export interface BriefWork { title: string; /** The state word the app uses (Needs you, Working, ...). */ state: string; owner: string | null }
export interface BriefAsk { text: string; state: 'open' | 'handed'; askedAt: number; repeatCount: number; /** Title of the item or chat it was handed to. */ handedTo: string | null }
export interface BriefDecision { text: string; who: 'person_said' | 'inferred' }
export interface BriefMessage { role: 'user' | 'assistant'; text: string; ts: number }

export interface BriefInput {
  /** Local date as YYYY-MM-DD. */
  today: string;
  now: number;
  /** The standing instructions, only for an agent that does not already get them in its system prompt. */
  instructions?: string | undefined;
  work: readonly BriefWork[];
  totalWork: number;
  needs: readonly BriefWork[];
  asks: readonly BriefAsk[];
  decisions: readonly BriefDecision[];
  /** Stored messages of the chat, oldest first (user and assistant text only). */
  messages: readonly BriefMessage[];
}

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim();
const clipEnd = (t: string, max: number, mark: string): string => (t.length <= max ? t : `${t.slice(0, Math.max(0, max - mark.length - 1)).trimEnd()} ${mark}`);
const clipLine = (t: string): string => clipEnd(oneLine(t), F.brief.lineChars, '…');

/** "3 h", "2 d": how long ago, in the one coarse unit a person says it in. */
export function ageWords(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

export interface Exchange { user: string; assistant: string | null; ts: number }

/**
 * The last exchanges, word for word. An exchange = one message of the person and what the coordinator said after it. The person's text is
 * whole (cut only past `userMessageMaxChars`, marked); the coordinator's answers are cut from the end. Newest first into the budget, so the
 * newest exchange is always there and older ones drop when the total passes `exchangeChars`.
 */
export function pickExchanges(messages: readonly BriefMessage[]): Exchange[] {
  const all: Exchange[] = [];
  for (const m of messages) {
    const text = m.text.trim();
    if (text === '') continue;
    if (m.role === 'user') all.push({ user: text, assistant: null, ts: m.ts });
    else if (all.length > 0) {
      const last = all[all.length - 1]!;
      last.assistant = last.assistant === null ? text : `${last.assistant}\n\n${text}`;
    }
  }
  const picked: Exchange[] = [];
  let used = 0;
  for (let i = all.length - 1; i >= 0 && picked.length < F.brief.exchanges; i--) {
    const e = all[i]!;
    const user = clipEnd(e.user, F.brief.userMessageMaxChars, F.copy.brief.cut);
    const assistant = e.assistant === null ? null : clipEnd(e.assistant, F.brief.answerChars, F.copy.brief.cut);
    const size = user.length + (assistant?.length ?? 0);
    if (picked.length > 0 && used + size > F.brief.exchangeChars) break;
    used += size;
    picked.unshift({ user, assistant, ts: e.ts });
  }
  return picked;
}

const rows = (list: readonly BriefWork[], cap: number): string[] => list.slice(0, cap).map((w) => `- ${w.state} · ${clipLine(w.title)}${F.copy.brief.owner2(w.owner)}`);

/** The brief, exactly as the new conversation receives it (and as the Fresh start row shows it). Sections with nothing to say are left out. */
export function buildBrief(i: BriefInput): string {
  const C = F.copy.brief;
  const out: string[] = [C.intro, C.today(i.today)];
  if (i.instructions !== undefined && i.instructions.trim() !== '') out.push(`${C.instructions}\n${i.instructions.trim()}`);
  const open = i.work.slice(0, F.brief.workRows);
  out.push(open.length === 0 ? C.workNone : [C.work(open.length, i.totalWork), ...rows(open, F.brief.workRows)].join('\n'));
  if (i.needs.length > 0) out.push([C.needs, ...rows(i.needs, F.brief.needsRows)].join('\n'));
  const asks = i.asks.slice(0, F.brief.asksRows).map((a) => C.askLine(clipLine(a.text), ageWords(i.now - a.askedAt), a.repeatCount, a.state === 'handed' ? a.handedTo ?? 'a Worker' : null));
  out.push(asks.length === 0 ? C.asksNone : [C.asks, ...asks].join('\n'));
  const said = i.decisions.filter((d) => d.who === 'person_said').slice(0, F.brief.decisionRows);
  const inferred = i.decisions.filter((d) => d.who === 'inferred').slice(0, F.brief.decisionRows);
  if (said.length > 0) out.push([C.decisions, ...said.map((d) => `- ${clipLine(d.text)}`)].join('\n'));
  if (inferred.length > 0) out.push([C.inferred, ...inferred.map((d) => `- ${clipLine(d.text)}`)].join('\n'));
  const ex = pickExchanges(i.messages);
  if (ex.length === 0) out.push(C.exchangesNone);
  else out.push([C.exchanges(ex.length), ...ex.map((e) => `${C.owner}: ${e.user}${e.assistant === null ? '' : `\n${C.you}: ${e.assistant}`}`)].join('\n\n'));
  out.push(C.closing);
  return out.join('\n\n');
}
