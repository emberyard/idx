import { PHONE_REMOTE } from '@idx/protocol/config';
import { REVIEW, shipDecision } from '@idx/protocol/config-review';
import type { ChatResult, Message, PrCheck, PrInfo } from '@idx/protocol/schemas';

/**
 * IDX-1166 (wave 5, lane F): what a phone shows of the turn-end card and the pull request, as pure functions both phone apps share.
 * The words are `REVIEW.copy` and the risk rules are `shipDecision`: nothing here writes its own text or its own safety rule.
 * A phone only reads and sends one message (the failing checks to the agent). Commit, push, open pull request, revert, accept,
 * undo and line comments stay on the Mac (`REVIEW.copy.phone.fromTheMac`).
 */

const C = REVIEW.copy;

export type PrGlyph = 'pending' | 'pass' | 'fail';
export type PrKind = 'pending' | 'passing' | 'failing' | 'none' | 'merged' | 'closed';

export interface PhoneShip {
  kind: PrKind;
  number: number;
  /** The ship row's words, as the spec's table: "PR #894 · 2 checks failing: build, lint". */
  text: string;
  glyph: PrGlyph | null;
  /** The chip's short word ("Checks failing") and its longer hover/accessible word ("2 checks failing"). */
  short: string;
  hover: string;
  failing: readonly string[];
  url: string | null;
  /** Only a failing, open pull request offers "Send failure to agent". */
  canSendFailure: boolean;
}

const failingNames = (checks: readonly PrCheck[]): string[] => checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel').map((c) => c.name);

/**
 * The state of a chat's pull request from the host's `pr` event (or `pr.checks` / `pr.status`). Same reading as the Mac's ship row:
 * failing only when nothing is still pending; a number is claimed only when the host gave a checks list.
 */
export function phoneShip(pr: PrInfo, checks: readonly PrCheck[]): PhoneShip {
  const base = { number: pr.number, url: pr.url, failing: [] as readonly string[], canSendFailure: false };
  if (pr.state === 'MERGED') return { ...base, kind: 'merged', text: C.card.prMerged(pr.number), glyph: null, short: 'merged', hover: 'merged' };
  if (pr.state === 'CLOSED') return { ...base, kind: 'closed', text: C.card.prClosed(pr.number), glyph: null, short: 'closed', hover: 'closed' };
  const bad = failingNames(checks);
  const pending = checks.filter((c) => c.bucket === 'pending').length;
  const total = checks.length;
  if (pr.checks === 'failing' || (bad.length > 0 && pending === 0)) {
    return {
      ...base, kind: 'failing', glyph: 'fail', short: C.chip.short.failing, failing: bad, canSendFailure: true,
      text: bad.length > 0 ? C.card.prFailing(pr.number, bad.length, bad) : `PR #${pr.number} · ${C.chip.short.failing}`,
      hover: bad.length > 0 ? C.chip.failing(bad.length) : C.chip.short.failing,
    };
  }
  if (pr.checks === 'pending' || pending > 0) {
    return {
      ...base, kind: 'pending', glyph: 'pending', short: C.chip.short.running,
      text: total > 0 ? C.card.prRunning(pr.number, total - pending, total) : `PR #${pr.number} · ${C.chip.short.running}`,
      hover: total > 0 ? C.chip.running(total - pending, total) : C.chip.short.running,
    };
  }
  if (pr.checks === 'passing') return { ...base, kind: 'passing', glyph: 'pass', short: C.chip.short.passed, text: C.card.prPassing(pr.number), hover: C.chip.passed };
  return { ...base, kind: 'none', glyph: null, short: C.chip.short.none, text: `PR #${pr.number} · ${C.chip.short.none}`, hover: C.chip.short.none };
}

/** The word under the ship row: the Mac does the rest. Not shown once the pull request is merged or closed. */
export function fromTheMac(s: PhoneShip | null): string | null {
  return s !== null && (s.kind === 'merged' || s.kind === 'closed') ? null : C.phone.fromTheMac;
}

// ---- the card's head and rows ------------------------------------------------------------------------------------------------

export interface PhoneCardFile { path: string; dir: string; name: string; add: number; del: number }
export interface PhoneCard {
  head: string;
  add: number;
  del: number;
  large: boolean;
  files: readonly PhoneCardFile[];
  /** Files the host did not list (the Mac holds them). */
  more: number;
}

const splitPath = (path: string): { dir: string; name: string } => {
  const i = path.lastIndexOf('/');
  return i < 0 ? { dir: '', name: path } : { dir: path.slice(0, i + 1), name: path.slice(i + 1) };
};

/** The card's head and file rows from the turn's result; `null` when the turn changed nothing (no card, as on the Mac). */
export function phoneCard(result: Pick<ChatResult, 'files'>, shown: number = PHONE_REMOTE.v2.result.filesShown): PhoneCard | null {
  // An answer that does not fit the shape (an odd or older Mac) is no card, never a crash.
  const f = (result as { files?: ChatResult['files'] } | null)?.files;
  if (!f || typeof f.count !== 'number' || f.count === 0 || !Array.isArray(f.list)) return null;
  const rows = f.list.slice(0, shown).map((x): PhoneCardFile => ({ path: x.path, ...splitPath(x.path), add: x.add, del: x.del }));
  return {
    head: C.card.files(f.count), add: f.add, del: f.del,
    large: f.count > REVIEW.largeFiles || f.add + f.del > REVIEW.largeLines,
    files: rows, more: Math.max(0, f.count - rows.length),
  };
}

// ---- Send failure to agent ---------------------------------------------------------------------------------------------------

/**
 * The number in the host's refusal "The agent has tried 3 times on this PR. Send again?" (the 3rd send onward asks first), or null when the
 * message is something else. The host counts the sends; the phone never keeps its own count.
 */
export function thirdSendAsk(message: string): number | null {
  const m = /tried (\d+) times on this PR/.exec(message);
  return m ? Number(m[1]) : null;
}

/** What pressing Send failure asks first, from the shared rule (`send-failure`): Low from the 1st, Medium from the 3rd. */
export function sendFailureAsk(sendNumber: number): { risk: 'low' | 'medium'; asks: boolean; word: string } {
  const d = shipDecision('send-failure', { sendNumber });
  return { risk: d.risk === 'medium' ? 'medium' : 'low', asks: d.asks, word: d.word };
}

/**
 * Methods a phone must never call (the Mac's guard refuses them: they are not in `PHONE_REMOTE.methods`). Listed so a test pins the
 * rule from both sides and so a client can see at a glance what stays on the Mac.
 */
export const PHONE_NEVER_CALLS: readonly string[] = [
  'git.status', 'git.commitPlan', 'git.commit', 'git.undoCommit', 'git.renameBranch',
  'pr.plan', 'pr.create', 'pr.rerunFailed', 'pr.shipHold',
  'session.revert', 'session.revertUndo', 'session.snapshotPlan', 'session.snapshotRestore', 'session.snapshotUndo',
  'review.accept', 'review.comment', 'review.sendComments', 'session.changes',
];

// ---- review comments and notes in the transcript -----------------------------------------------------------------------------

export interface PhoneReviewComment { id: string; path: string; line: number; endLine: number; text: string }

/** The line comments a user message carries ("Review comments (3)"), or null. */
export function reviewCommentsOf(m: Pick<Message, 'parts'>): { items: readonly PhoneReviewComment[]; label: string } | null {
  for (const p of m.parts) if (p.type === 'review_comments' && p.items.length > 0) return { items: p.items, label: C.reviewCommentsBubble(p.items.length) };
  return null;
}

/** How many files the note names ("src/a.ts: whole file put back…", "src/b.ts: change 2 of 3 put back…"); the same count the Mac's line uses. */
const filesIn = (note: string): number => new Set([...note.matchAll(/(\S+): (?:whole file|change \d+ of)/g)].map((x) => x[1])).size;

/** The muted "Told the agent: 2 files reverted" line above a user message, with the note itself behind it. */
export function agentNoteOf(m: Pick<Message, 'parts'>): { label: string; note: string } | null {
  for (const p of m.parts) if (p.type === 'agent_note') return { label: C.toldTheAgent(Math.max(1, filesIn(p.text))), note: p.text };
  return null;
}

/** The base name of a commented file with its line: "sort.py:12". */
export const commentRef = (c: Pick<PhoneReviewComment, 'path' | 'line'>): string => `${c.path.slice(c.path.lastIndexOf('/') + 1)}:${c.line}`;

/** A reason reads as a sentence: a final period when the text does not already end one. */
export function asSentence(text: string): string {
  const t = text.trim();
  if (!t || /[.!?…]$/.test(t)) return t;
  return `${t}.`;
}

/**
 * The approval card's heading is the risk sentence. The chat header keeps the chat's name, so the card does not repeat it.
 * With no reason, the request's own title stays.
 */
export function approvalHeading(title: string, reason: string | null | undefined): { heading: string; reasonIsHeading: boolean } {
  const r = reason?.trim() ?? '';
  if (!r) return { heading: title, reasonIsHeading: false };
  return { heading: asSentence(r), reasonIsHeading: true };
}

const ASK_CHARS = 80;

const firstAsk = (messages: readonly { role: string; queued?: boolean | undefined; parts: readonly { type: string; text?: string | undefined }[] }[]): string | null => {
  for (const m of messages) {
    if (m.role !== 'user' || m.queued) continue;
    for (const p of m.parts) {
      if (p.type === 'text' && p.text?.trim()) return p.text.trim();
    }
  }
  return null;
};

const normAsk = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * The chat header. A stored title that is the ask (or the start of it) stays. A stored title that is about something else
 * gives way to the first request, so the header matches what was asked.
 */
export function shownChatTitle(
  stored: string | null | undefined,
  messages: readonly { role: string; queued?: boolean | undefined; parts: readonly { type: string; text?: string | undefined }[] }[],
  untitled: string,
): string {
  const ask = firstAsk(messages);
  const title = (stored ?? '').trim();
  if (!ask) return title || untitled;
  const line = ask.split('\n')[0]!.trim();
  const short = line.length > ASK_CHARS ? `${line.slice(0, ASK_CHARS - 1)}…` : line;
  if (!title) return short;
  const a = normAsk(title);
  const b = normAsk(ask);
  if (a && b && (b.startsWith(a) || a.startsWith(b))) return title;
  return short;
}

/** A hyphen inside a branch or path is part of the token. It is not a place to break the line. Flags stay as typed. Copy still uses the original text. */
export function keepCommandTokens(text: string): string {
  return text.split(/(\s+)/).map((part) => (part.includes('/') ? part.replaceAll('-', '\u2011') : part)).join('');
}
