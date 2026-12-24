import { REVIEW, SHIP_UI, shipDecision, type ShipActionId, type ShipContext, type ShipDecision } from '@idx/protocol/config-review';
import type { GitStatus, PrCheck, PrInfo } from '@idx/protocol/schemas';
import type { RiskTier } from '../approval/riskWord';

/**
 * ticket 1166 (lane E): the pure part of the ship UI. What state the ship row is in, what its words are, and what an action's confirmation is
 * (always read from `shipDecision`, never written in the interface).
 */

const C = REVIEW.copy;
/** A branch in a status sentence gives up its middle only when it is really long; the line itself truncates when it overflows (ticket 1183). */
const STATUS_BRANCH_CHARS = SHIP_UI.statusBranchChars;

/** A branch name that is too long gives up its middle, never its end ("feat/ABC-12-…-helper"). Used by the branch chip and by the status words, so a sentence never loses its tail. */
export function middle(text: string, max: number = SHIP_UI.branchChipChars): string {
  if (text.length <= max) return text;
  const tail = Math.ceil((max - 1) / 2.5);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(-tail)}`;
}

/** The confirmation of an action in a situation: the tier the approval flow runs at (a `none` action asks for nothing and is a Low press). */
export function confirmFor(action: ShipActionId, ctx: ShipContext = {}): { tier: RiskTier; decision: ShipDecision } {
  const decision = shipDecision(action, ctx);
  return { tier: decision.risk === 'none' ? 'low' : decision.risk, decision };
}

export type ShipKind = 'changed' | 'committed' | 'pushed' | 'pr-pending' | 'pr-passing' | 'pr-failing' | 'pr-none' | 'pr-merged' | 'pr-closed';

export interface ChecksSummary { total: number; done: number; failing: readonly string[]; pending: number }

/** Counts from the checks list; `null` when the host gave no list (then no number is claimed). */
export function summariseChecks(checks: readonly PrCheck[]): ChecksSummary | null {
  if (checks.length === 0) return null;
  const failing = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel').map((c) => c.name);
  const pending = checks.filter((c) => c.bucket === 'pending').length;
  return { total: checks.length, done: checks.length - pending, failing, pending };
}

export interface ShipState {
  kind: ShipKind;
  /** The ship row's words, exactly as the spec's table. */
  text: string;
  /** Glyph shape for the checks state. */
  glyph: 'pending' | 'pass' | 'fail' | null;
  /** The one action slot; `null` = none. */
  action: 'commit' | 'push-pr' | 'open-pr-sheet' | 'open-pr' | 'send-failure' | null;
  sha?: string;
  branch?: string;
  pr?: PrInfo;
  summary?: ChecksSummary | null;
  /** ticket 1934: newer work than the pull request: the PR's own words, said after the work's. */
  note?: string;
}

export interface ShipInput {
  git: GitStatus | null;
  pr: PrInfo | null;
  checks: readonly PrCheck[];
  /** The commit this window made, if any. */
  committedHere: { sha: string; branch: string } | null;
}

/**
 * Where the chat's work is. The ship state belongs to the chat; only the newest card shows it. `null` = no ship row (not a git folder, or git
 * has not answered). A commit is shown only while HEAD really is a commit that is not pushed or is pushed without a PR: never "committed" when it is not.
 * ticket 1934: work newer than the pull request (uncommitted, unpushed) comes first, with its action; the PR's words follow it.
 */
export function deriveShip(i: ShipInput): ShipState | null {
  const g = i.git;
  if (g === null || !g.repo) return null;
  if (!i.pr) return gitState(i, g);
  const pr = prState(i.pr, i.checks);
  const last = g.lastCommit;
  // Without an upstream `ahead` also counts commits a squash merge left behind, so only a commit made here counts then.
  const unpushed = (g.upstream !== null && g.ahead > 0) || (!!last && !last.pushed && madeHere(i, last));
  // Failing checks stay first over files that may not be this chat's (a shared folder).
  if (!unpushed && (g.dirty === 0 || pr.kind === 'pr-failing')) return pr;
  const work = gitState(i, g);
  if (work === null || (work.kind !== 'committed' && work.kind !== 'changed')) return pr;
  return { ...work, pr: i.pr, note: pr.text, text: `${work.text} · ${pr.text}` };
}

const madeHere = (i: ShipInput, last: GitStatus['lastCommit']): boolean => i.committedHere !== null && !!last && last.sha.startsWith(i.committedHere.sha.slice(0, 7));

function prState(p: PrInfo, checks: readonly PrCheck[]): ShipState {
  if (p.state === 'MERGED') return { kind: 'pr-merged', text: C.card.prMerged(p.number), glyph: null, action: null, pr: p };
  if (p.state === 'CLOSED') return { kind: 'pr-closed', text: C.card.prClosed(p.number), glyph: null, action: null, pr: p };
  const s = summariseChecks(checks);
  const failing = p.checks === 'failing' || (s !== null && s.failing.length > 0 && s.pending === 0);
  if (failing) {
    const text = s !== null && s.failing.length > 0 ? C.card.prFailing(p.number, s.failing.length, s.failing) : `PR #${p.number} · ${C.chip.short.failing}`;
    return { kind: 'pr-failing', text, glyph: 'fail', action: 'send-failure', pr: p, summary: s };
  }
  if (p.checks === 'pending' || (s !== null && s.pending > 0)) {
    const text = s !== null ? C.card.prRunning(p.number, s.done, s.total) : `PR #${p.number} · ${C.chip.short.running}`;
    return { kind: 'pr-pending', text, glyph: 'pending', action: 'open-pr', pr: p, summary: s };
  }
  if (p.checks === 'passing') return { kind: 'pr-passing', text: C.card.prPassing(p.number), glyph: 'pass', action: 'open-pr', pr: p, summary: s };
  return { kind: 'pr-none', text: `PR #${p.number} · ${C.chip.short.none}`, glyph: null, action: 'open-pr', pr: p, summary: s };
}

function gitState(i: ShipInput, g: GitStatus): ShipState | null {
  const last = g.lastCommit;
  // The commit made from this window is HEAD: the card says so even while other files (a .env, notes the chat never touched) are still changed in the folder.
  const mine = madeHere(i, last);
  if (mine && last) {
    if (last.pushed && g.upstream) return { kind: 'pushed', text: C.card.pushed(g.upstream), glyph: null, action: 'open-pr-sheet', sha: last.sha, branch: g.branch };
    if (!last.pushed) return { kind: 'committed', text: C.card.committed(last.sha.slice(0, 7), middle(g.branch, STATUS_BRANCH_CHARS)), glyph: null, action: 'push-pr', sha: last.sha, branch: g.branch };
  }
  if (g.dirty === 0 && last) {
    if (last.pushed) {
      // Pushed, with no pull request: only when the branch has an upstream to say so.
      if (g.upstream) return { kind: 'pushed', text: C.card.pushed(g.upstream), glyph: null, action: 'open-pr-sheet', sha: last.sha, branch: g.branch };
      return null;
    }
    if (g.ahead > 0 || madeHere(i, last)) {
      return { kind: 'committed', text: C.card.committed(last.sha.slice(0, 7), middle(g.branch, STATUS_BRANCH_CHARS)), glyph: null, action: 'push-pr', sha: last.sha, branch: g.branch };
    }
    return null;
  }
  if (g.dirty === 0) return null;
  return { kind: 'changed', text: C.card.uncommitted(middle(g.branch, STATUS_BRANCH_CHARS)), glyph: null, action: 'commit', branch: g.branch };
}

/** The words of the PR chip on the header, sidebar, Inbox and phone. */
export function chipWord(pr: PrInfo, checks: readonly PrCheck[]): { hover: string; short: string; glyph: 'pending' | 'pass' | 'fail' | null } {
  if (pr.state !== 'OPEN') return { hover: pr.state === 'MERGED' ? 'merged' : 'closed', short: pr.state === 'MERGED' ? 'merged' : 'closed', glyph: null };
  const s = summariseChecks(checks);
  if (pr.checks === 'failing' || (s !== null && s.failing.length > 0 && s.pending === 0)) {
    return { hover: s !== null && s.failing.length > 0 ? C.chip.failing(s.failing.length) : C.chip.short.failing, short: C.chip.short.failing, glyph: 'fail' };
  }
  if (pr.checks === 'pending' || (s !== null && s.pending > 0)) return { hover: s !== null ? C.chip.running(s.done, s.total) : C.chip.short.running, short: C.chip.short.running, glyph: 'pending' };
  if (pr.checks === 'passing') return { hover: C.chip.passed, short: C.chip.short.passed, glyph: 'pass' };
  return { hover: C.chip.short.none, short: C.chip.short.none, glyph: null };
}

/** Card head state (the part of `data-state` that does not depend on git). */
export type HeadKind = 'changed' | 'large' | 'partly-reverted' | 'undone' | 'unknown';
export function headKind(f: { files: number; lines: number; reverted: number; undone: boolean; unknown: boolean }): HeadKind {
  if (f.unknown) return 'unknown';
  if (f.undone) return 'undone';
  if (f.reverted > 0) return 'partly-reverted';
  if (f.files > REVIEW.largeFiles || f.lines > REVIEW.largeLines) return 'large';
  return 'changed';
}

/** The two exact commands a push and pull request run (shown before the second press). */
export function shipCommands(p: { head: string; base: string; title: string; draft: boolean; pushed: boolean; openPr?: number | undefined }): string[] {
  const q = (s: string): string => `"${s.replace(/(["\\$`])/g, '\\$1')}"`;
  return [
    ...(p.pushed ? [] : [`git push -u origin ${p.head}`]),
    ...(p.openPr === undefined ? [`gh pr create --base ${p.base} --head ${p.head} --title ${q(p.title)} --body-file -${p.draft ? ' --draft' : ''}`] : []),
  ];
}

/** A key like `ABC-123` at the start of a title. */
export const TITLE_KEY = /^([A-Z][A-Z0-9]+-\d+)(?:\b|\s|:)/;
export const titleHasKey = (title: string): boolean => TITLE_KEY.test(title.trim());

/** The default name for a new branch: `feat/<KEY>-<slug>` or `idx/<slug>`; the host suggests one, this only repairs an empty suggestion. */
export function branchSlug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, REVIEW.commit.newBranchSlugMax).replace(/-+$/, '');
}

/** A branch the rules protect (`REVIEW.protectedBranches`, with `release/*` style globs) or the remote's default branch. Nothing is pushed to one from here. */
export function isProtectedBranch(branch: string, defaultBranch: string | null = null): boolean {
  if (defaultBranch !== null && branch === defaultBranch) return true;
  return REVIEW.protectedBranches.some((p) => (p.endsWith('/*') ? branch.startsWith(p.slice(0, -1)) : p === branch));
}
