/**
 * IDX-1546: what a question, plan, form or approval leaves in the thread once it is over: pure (no Node, no DOM). The host builds the
 * record from the stored request and what happened to it; the window draws it. Words only from `DECISION_RECORD`.
 */
import { AWAY_ANSWER } from './config-away.js';
import { DECISION_RECORD } from './config-approval-card.js';
import { PERMISSION_ANSWER, PRODUCT_NAME, STOPPED_ASK } from './config.js';
import type { NoticePart, Permission, PermissionDecision, PermissionResolution } from './schemas/entities.js';

export type DecisionRecord = NonNullable<NoticePart['decision']>;
export type DecisionWho = DecisionRecord['who'];

const asRecord = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Which kind of card a request is. */
export function decisionKind(p: Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>): DecisionRecord['kind'] {
  if (p.elicitation !== undefined) return 'form';
  if (p.tool === AWAY_ANSWER.planTool) return 'plan';
  if (p.isQuestion === true || p.tool === AWAY_ANSWER.questionTool) return 'question';
  return 'approval';
}

/** The person's own words in a deny message: the card wraps them in a fixed sentence for the agent; the wrapper is not the person's note. */
export function fullNoteOf(message: string | undefined): string | undefined {
  if (!message) return undefined;
  let t = message.trim();
  if (t === PERMISSION_ANSWER.denyDefault || t === PERMISSION_ANSWER.keepPlanning) return undefined;
  for (const prefix of [PERMISSION_ANSWER.denyReasonPrefix, PERMISSION_ANSWER.keepPlanning, PERMISSION_ANSWER.keepPlanningFeedbackPrefix]) {
    if (t.startsWith(prefix)) t = t.slice(prefix.length).trim();
  }
  return t === '' ? undefined : t;
}

const noteOf = (message: string | undefined): string | undefined => fullNoteOf(message)?.slice(0, DECISION_RECORD.maxTextChars);

/**
 * ticket 1921: typed "Other" words that sit beside a picked option, one line per question. A CLI that takes only option ids back cannot
 * carry them, so they go as a message. With nothing picked at all, the whole answer already travels as text: nothing extra.
 */
export function typedBesidePicks(input: unknown, answers: Record<string, string | string[]>): string | undefined {
  const raw = asRecord(input).questions;
  let picked = false;
  const typed: string[] = [];
  for (const q of Array.isArray(raw) ? raw : []) {
    const question = String(asRecord(q).question ?? '');
    const options = asRecord(q).options;
    const labels = new Set((Array.isArray(options) ? options : []).map((o) => String(asRecord(o).label ?? '')));
    const given = answers[question];
    for (const a of given === undefined ? [] : Array.isArray(given) ? given : [given]) {
      if (labels.has(a)) picked = true;
      else typed.push(STOPPED_ASK.text.question(question, a));
    }
  }
  return picked && typed.length > 0 ? typed.join('\n') : undefined;
}

const clip = (s: string): string => (s.length > STOPPED_ASK.quoteMaxChars ? `${s.slice(0, STOPPED_ASK.quoteMaxChars)}…` : s);

/** What one waiting request asks, in a few words: the question itself, else `what` (the host's line for a tool). */
export function waitingLine(p: Pick<Permission, 'tool' | 'input' | 'isQuestion' | 'elicitation'>, what: string): string {
  if (decisionKind(p) !== 'question') return clip(what);
  return clip(questionsOf(p.input).map((q) => q.question).join(' / ') || what);
}

/** The answer to a request whose chat is not running, as the next message: the request quoted, then what you chose. */
export function stoppedAnswerText(
  p: Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>, decision: PermissionDecision,
  extra: { message?: string | undefined; answers?: Record<string, string | string[]> | undefined; mode?: string | undefined; elicitation?: { action: string; content?: Record<string, unknown> | undefined } | undefined },
  what: string,
): string {
  const T = STOPPED_ASK.text;
  const note = fullNoteOf(extra.message);
  const because = note ? T.because(clip(note)) : '';
  if (p.elicitation) {
    const e = extra.elicitation;
    const who = p.elicitation.serverName;
    if (e?.action === 'accept') {
      const lines = Object.entries(e.content ?? {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
      return clip(T.form(who, `here it is.${lines.length ? `\n${lines.join('\n')}` : ''}`));
    }
    return T.form(who, e?.action === 'cancel' ? 'I closed it without answering.' : 'I decline to answer.');
  }
  if (p.tool === AWAY_ANSWER.questionTool || p.isQuestion === true) {
    const entries = Object.entries(extra.answers ?? {});
    if (decision === 'deny' || entries.length === 0) return T.tool('answer your question', `I would rather not answer it.${because}`);
    return entries.map(([q, a]) => T.question(clip(q), Array.isArray(a) ? a.join(', ') : a)).join('\n');
  }
  if (p.tool === AWAY_ANSWER.planTool) {
    if (decision === 'allow') return T.plan(`${T.planApproved}${extra.mode ? ` (switch to ${extra.mode} mode)` : ''}`);
    return T.plan(`${T.planKeep}${because}`);
  }
  if (decision === 'deny') return T.tool(clip(what), `${T.toolDenied}${because}`);
  return T.tool(clip(what), T.toolAllowed);
}

/** The questions of an AskUserQuestion request, every option marked chosen or not by `answers` (question text to label or labels). */
export function questionsOf(input: unknown, answers?: Record<string, string | string[]>): NonNullable<DecisionRecord['questions']> {
  const raw = asRecord(input).questions;
  const list = Array.isArray(raw) ? raw : [];
  return list.slice(0, DECISION_RECORD.maxQuestions).map((q) => {
    const r = asRecord(q);
    const question = text(r.question, DECISION_RECORD.maxTextChars);
    const header = text(r.header, 200);
    const given = answers?.[question];
    const picked = given === undefined ? [] : Array.isArray(given) ? given : [given];
    const options = (Array.isArray(r.options) ? r.options : []).slice(0, DECISION_RECORD.maxOptions).map((o) => {
      const label = text(asRecord(o).label, 300);
      const description = text(asRecord(o).description, 600);
      return { label, ...(description ? { description } : {}), chosen: picked.includes(label) };
    });
    const labels = new Set(options.map((o) => o.label));
    const other = picked.filter((x) => !labels.has(x)).join(', ').slice(0, DECISION_RECORD.maxTextChars);
    return { ...(header ? { header } : {}), question, multiSelect: r.multiSelect === true, options, ...(other ? { other } : {}) };
  });
}

export interface DecisionInput {
  permission: Pick<Permission, 'tool' | 'input' | 'title' | 'isQuestion' | 'elicitation'>;
  resolution: PermissionResolution;
  who: DecisionWho;
  /** The phone's name, or the words of the rule that answered. */
  by?: string | undefined;
  at: number;
  answers?: Record<string, string | string[]> | undefined;
  message?: string | undefined;
  /** An approval's plain line of what was asked to run (the host's own summary). */
  asked?: string | undefined;
}

/** The record and its plain title. An approval's title keeps the older "Allowed by you from …" words, built by the host and passed in `approvalTitle`. */
export function buildDecision(i: DecisionInput, approvalTitle: string): { title: string; decision: DecisionRecord } {
  const kind = decisionKind(i.permission);
  const answered = i.resolution === 'allow' || i.resolution === 'always';
  const note = noteOf(i.message);
  const base = { kind, who: i.who, ...(i.by ? { by: i.by.slice(0, 200) } : {}), at: i.at, ...(note ? { note } : {}) };
  if (kind === 'question') {
    const questions = questionsOf(i.permission.input, answered ? i.answers : undefined);
    const labels = questions.flatMap((q) => [...q.options.filter((o) => o.chosen).map((o) => o.label), ...(q.other ? [q.other] : [])]);
    const away = i.who === 'away';
    return {
      title: answered && labels.length > 0 ? DECISION_RECORD.copy.answered(labels.join(', ')) : DECISION_RECORD.copy.skippedQuestion,
      decision: { ...base, outcome: answered ? (away ? 'away' : 'answered') : 'skipped', asked: questions.map((q) => q.question).join('\n').slice(0, DECISION_RECORD.maxAskedChars), questions },
    };
  }
  if (kind === 'plan') {
    const plan = text(asRecord(i.permission.input).plan, DECISION_RECORD.maxAskedChars);
    return { title: answered ? DECISION_RECORD.copy.approvedPlan : DECISION_RECORD.copy.keptPlanning, decision: { ...base, outcome: answered ? 'approved' : 'kept_planning', asked: plan } };
  }
  if (kind === 'form') {
    const asked = text(i.permission.elicitation?.message, DECISION_RECORD.maxAskedChars);
    return { title: answered ? DECISION_RECORD.copy.answeredForm : DECISION_RECORD.copy.declinedForm, decision: { ...base, outcome: answered ? 'answered' : 'skipped', asked } };
  }
  return { title: approvalTitle, decision: { ...base, outcome: i.resolution === 'always' ? 'always' : answered ? 'allowed' : 'denied', asked: (i.asked ?? '').slice(0, DECISION_RECORD.maxAskedChars) } };
}

/** "You, on this Mac · 14:52": who decided and when. `at` is the time in the app's own format. */
export function whoLine(d: Pick<DecisionRecord, 'who' | 'by'>, at: string): string {
  const C = DECISION_RECORD.copy.whoLine;
  switch (d.who) {
    case 'phone': return C.phone(d.by, at);
    case 'away': return C.away(PRODUCT_NAME, at);
    case 'rule': return C.rule(d.by ?? '', at);
    case 'agent': return C.agent(at);
    case 'none': return C.none(at);
    default: return C.mac(at);
  }
}
