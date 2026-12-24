import { judgeRun, type CheckState } from '@idx/protocol/check-runs';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { REVIEW, SHIP_HOST, shipDecision } from '@idx/protocol/config-review';
import { checksOf } from '@idx/protocol/jira-links';
import type { PrCheck, PrChecksResult, PrCreateParams, PrInfo, PrPlan } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import type { Db } from '../db/database.js';
import { conflict, invalid } from '../errors.js';
import { GitCore, type Repo } from '../git/git-core.js';
import { assertShipGhAllowed, isProtectedBranch } from '../git/git-allow.js';
import type { ShipRunner } from '../git/git-run.js';
import { ghWords, lastLines, notAllowed, pushWords } from '../git/ship-errors.js';
import { baseKey, draftKey, suggestedBranch, ticketKeyFor, type ShipHost } from '../git/ship-host.js';
import type { PlanBook } from '../git/plan-book.js';
import type { ShipStore } from '../git/ship-store.js';

/**
 * IDX-1166 lane C: the chat's pull request (spec 5.4, 5.5, 6 and 6.5). It plans and opens one (push, then `gh pr create`), reads its checks
 * by polling (read-only: `pr view`, `pr checks`, `run view`), builds what the agent is told when checks fail, sends that on the owner's
 * press, re-runs failed checks on the owner's press, and keeps the guard on the agent's own pushes. It never signs in, never runs a write on
 * a timer, and never sends anything to the agent by itself.
 */

export interface Timers { set(fn: () => void, ms: number): unknown; clear(t: unknown): void }

export interface PrDeps {
  db: Db;
  now: () => number;
  log: Log;
  host: ShipHost;
  runner: ShipRunner;
  core: GitCore;
  store: ShipStore;
  plans: PlanBook;
  /** `broadcast('pr', event)`: windows and phones read this and never poll. */
  broadcast: (event: 'pr', payload: { type: 'pr'; sessionId: string; pr: PrInfo | null; checks: PrCheck[]; unavailable?: string }) => void;
  /** The owner is told once per head commit that checks are failing (the existing notification path). */
  notify?: ((n: { sessionId: string; number: number; failing: number; sha: string }) => void) | undefined;
  timers?: Timers | undefined;
}

interface Tracked { sessionId: string; number: number; nextAt: number; failures: number; lastKey: string; lastPushAt: number }

const BUCKETS: readonly PrCheck['bucket'][] = ['pass', 'fail', 'pending', 'skipping', 'cancel'];
const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asTime = (v: unknown): string | null => (typeof v === 'string' && v !== '' && !v.startsWith('0001-') ? v : null);

export function toChecks(raw: unknown): PrCheck[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r): PrCheck => {
    const c = (r ?? {}) as Record<string, unknown>;
    const bucket = BUCKETS.find((b) => b === c.bucket) ?? 'pending';
    return { name: asString(c.name), workflow: asString(c.workflow), state: asString(c.state), bucket, link: asString(c.link), startedAt: asTime(c.startedAt), completedAt: asTime(c.completedAt) };
  });
}

const failing = (checks: readonly PrCheck[]): PrCheck[] => checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
const pending = (checks: readonly PrCheck[]): boolean => checks.some((c) => c.bucket === 'pending');

/** The PR's check summary as the chip shows it: the polled list first, then gh's own rollup when no list is available. */
export function checksSummary(checks: readonly PrCheck[], rollup: unknown): PrInfo['checks'] {
  if (checks.length === 0) return checksOf(rollup);
  if (failing(checks).length > 0) return 'failing';
  return pending(checks) ? 'pending' : 'passing';
}

interface PrView { info: PrInfo; sha: string; title: string; branch: string }

export class PrService {
  private readonly tracked = new Map<string, Tracked>();
  private timer: unknown = null;
  private timerAt = 0;
  private running = false;
  private readonly t: Timers;
  /** ticket 1967: when each chat's pull request was last asked of gh, and the chats being re-read now. */
  private readonly readAt = new Map<string, number>();
  private readonly rereading = new Set<string>();
  /** Chats whose turn ended while a read was running: read once more when it finishes. */
  private readonly again = new Set<string>();

  constructor(private readonly d: PrDeps) {
    this.t = d.timers ?? { set: (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h; }, clear: (x) => clearTimeout(x as ReturnType<typeof setTimeout>) };
  }

  // ---- settings (the base and the draft toggle remembered per project) ---------------------------------------------------------------

  private setting(key: string): string | null {
    const r = this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }
  private remember(key: string, value: string): void {
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ---- reading the remote through gh --------------------------------------------------------------------------------------------

  private async view(cwd: string, number: number | null): Promise<PrView | null> {
    const fields = 'number,state,statusCheckRollup,url,isDraft,title,headRefName,headRefOid';
    const r = await this.d.runner.gh(cwd, number === null ? ['pr', 'view', '--json', fields] : ['pr', 'view', String(number), '--json', fields]);
    if (r.code !== 0) { this.lastFailure = r; return null; }
    this.lastFailure = null;
    try {
      const j = JSON.parse(r.stdout) as Record<string, unknown>;
      if (typeof j.number !== 'number' || !Number.isInteger(j.number) || j.number < 1) return null;
      if (j.state !== 'OPEN' && j.state !== 'MERGED' && j.state !== 'CLOSED') return null;
      const url = typeof j.url === 'string' && /^https:\/\//.test(j.url) ? j.url : null;
      return { info: { number: j.number, state: j.state, checks: checksOf(j.statusCheckRollup), draft: j.isDraft === true, url }, sha: asString(j.headRefOid), title: asString(j.title), branch: asString(j.headRefName) };
    } catch { return null; }
  }
  private lastFailure: import('../git/git-run.js').RunResult | null = null;

  /** `gh pr checks <n> --json …`. gh exits non-zero while checks are pending or failing but still prints them; "no checks reported" is an empty list. */
  private async readChecks(cwd: string, number: number): Promise<{ checks: PrCheck[] } | { error: import('../git/git-run.js').RunResult }> {
    const r = await this.d.runner.gh(cwd, ['pr', 'checks', String(number), '--json', REVIEW.checks.fields]);
    const text = r.stdout.trim();
    if (text.startsWith('[')) { try { return { checks: toChecks(JSON.parse(text)) }; } catch { /* fall through to an error */ } }
    if (r.code !== 0 && /no checks reported/i.test(`${r.stderr}${r.stdout}`)) return { checks: [] };
    return { error: r };
  }

  /** One fresh read of the PR and its checks (what the failure report and the re-run are built from). Throws plain words. */
  private async readNow(sessionId: string): Promise<{ view: PrView; checks: PrCheck[]; cwd: string }> {
    const s = this.d.host.session(sessionId);
    const row = this.d.store.get(sessionId);
    const view = await this.view(s.cwd, row?.prNumber ?? null);
    if (view === null) { const f = this.lastFailure; throw conflict(f !== null && ghWordsKnown(f) ? ghWords(f) : SHIP_HOST.copy.noPr); }
    const c = await this.readChecks(s.cwd, view.info.number);
    if ('error' in c) throw conflict(ghWords(c.error));
    return { view, checks: c.checks, cwd: s.cwd };
  }

  // ---- pr.plan ------------------------------------------------------------------------------------------------------------------

  private async prFingerprint(repo: Repo, branch: string, remoteUrl: string): Promise<string> {
    const remote = await this.d.runner.git(repo.folder, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`]);
    return [branch, repo.head ?? '', remote.code === 0 ? remote.stdout.trim() : '', remoteUrl].join('\0');
  }

  /** The remote branch the head is closest to: the one with the fewest commits in `origin/<b>..HEAD` (never one with none). `bases` is in preference order; the first of a tie wins. Read-only `git log`. */
  private async nearestBase(folder: string, bases: readonly string[]): Promise<string | null> {
    let best: { base: string; n: number } | null = null;
    for (const b of bases.slice(0, REVIEW.commit.baseCandidatesMax)) {
      const r = await this.d.runner.git(folder, ['log', '--format=%h', '-n', '500', `refs/remotes/origin/${b}..HEAD`], { maxBytes: SHIP_HOST.limits.logBytes });
      if (r.code !== 0) continue;
      const n = r.stdout.split('\n').filter((l) => l !== '').length;
      if (n > 0 && (best === null || n < best.n)) best = { base: b, n };
    }
    return best?.base ?? null;
  }

  async plan(sessionId: string): Promise<PrPlan> {
    const s = this.d.host.session(sessionId);
    const repo = await this.d.core.repo(s.cwd);
    const head = await this.d.core.branch(repo.folder);
    if (head === null) throw conflict(SHIP_HOST.copy.detached);
    if (repo.head === null) throw conflict(SHIP_HOST.copy.noCommits);
    const remoteUrl = await this.d.core.remoteUrl(repo.folder);
    if (remoteUrl === null) throw conflict(SHIP_HOST.copy.noRemote);
    const rv = await this.d.runner.gh(repo.folder, ['repo', 'view', '--json', 'nameWithOwner,visibility,defaultBranchRef,url']);
    if (rv.code !== 0) throw conflict(ghWords(rv));
    let info: { nameWithOwner?: unknown; visibility?: unknown; defaultBranchRef?: { name?: unknown } | null };
    try { info = JSON.parse(rv.stdout) as typeof info; } catch { throw conflict(REVIEW.copy.ship.ghError(rv.stdout || 'gh gave no answer')); }
    const visibility = String(info.visibility ?? 'PRIVATE').toLowerCase();
    const vis: PrPlan['visibility'] = visibility === 'public' ? 'public' : visibility === 'internal' ? 'internal' : 'private';
    const ghDefault = typeof info.defaultBranchRef?.name === 'string' ? info.defaultBranchRef.name : null;
    const defaultBranch = ghDefault ?? await this.d.core.defaultBranch(repo.folder);
    if (isProtectedBranch(head, defaultBranch)) throw conflict(SHIP_HOST.copy.onProtectedHead(head));
    const fingerprint = await this.prFingerprint(repo, head, remoteUrl);

    const refs = await this.d.runner.git(repo.folder, ['rev-parse', '--abbrev-ref', '--remotes=origin']);
    const listed = [...new Set(refs.stdout.split('\n').map((l) => l.trim().replace(/^origin\//, '')).filter((b) => b !== '' && b !== 'HEAD' && b !== head))];
    // The remote's default branch first, then the rest.
    const bases = defaultBranch !== null && defaultBranch !== head ? [defaultBranch, ...listed.filter((b) => b !== defaultBranch)] : listed;
    const remembered = this.setting(baseKey(s.projectId));
    // Else the remote branch this one was cut from (fewest commits ahead of it; a tie goes to the default branch), so a repository
    // that merges into `dev` is not offered `main`.
    const base = remembered !== null && bases.includes(remembered) ? remembered : await this.nearestBase(repo.folder, bases) ?? defaultBranch ?? bases[0] ?? 'main';

    const baseRef = `refs/remotes/origin/${base}`;
    const haveBase = (await this.d.runner.git(repo.folder, ['rev-parse', '--verify', '-q', baseRef])).code === 0;
    const range = haveBase ? [`${baseRef}..HEAD`] : ['-n', '20', 'HEAD'];
    const log = await this.d.runner.git(repo.folder, ['log', '--format=%h%x00%s', ...range], { maxBytes: SHIP_HOST.limits.logBytes });
    const commits = log.stdout.split('\n').filter((l) => l !== '').slice(0, 100).map((l) => { const [sha, subject] = l.split('\0'); return { sha: sha ?? '', subject: subject ?? '' }; });
    const lastSubject = commits[0]?.subject ?? s.title;

    const key = ticketKeyFor(s, this.d.host.jiraKey(sessionId), head);
    const title = key !== null && !lastSubject.startsWith(key) ? `${key} ${lastSubject}` : lastSubject;
    const stat = await this.d.runner.git(repo.folder, ['diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', ...(haveBase ? [`${baseRef}...HEAD`] : ['HEAD~1', 'HEAD'])], { maxBytes: SHIP_HOST.limits.statBytes });
    const files = stat.stdout.split('\n').map((l) => /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l)).filter((m): m is RegExpExecArray => m !== null)
      .map((m) => ({ path: m[3]!, add: m[1] === '-' ? 0 : Number(m[1]), del: m[2] === '-' ? 0 : Number(m[2]) }));
    // ticket 1918: each command with how it ended; the last run of the same command line wins.
    const ran = new Map<string, CheckState>();
    const isCheck = new RegExp(`\\b(?:${REVIEW.checkCommands})\\b`);
    for (const run of this.d.host.commands(sessionId)) {
      const hits = judgeRun(run, (step) => isCheck.test(step));
      const worst = hits.find((h) => h.state === 'failed') ?? hits.find((h) => h.state !== 'passed') ?? hits[0];
      if (worst) ran.set(run.command.trim().split('\n')[0]!.slice(0, SHIP_HOST.limits.commandChars), worst.state);
    }
    const body = REVIEW.copy.ship.body({
      title: s.title, what: this.d.host.turns(sessionId).map((t) => t.line).slice(-REVIEW.commit.prWhatMax), files,
      add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0), checks: [...ran].slice(-6).map(([command, state]) => ({ command, state })),
    });
    const remote = await this.d.runner.git(repo.folder, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${head}`]);
    const pushed = remote.code === 0 && remote.stdout.trim() === repo.head;
    const open = await this.openFor(repo.folder, this.d.store.get(sessionId)?.prNumber ?? null, head);
    const token = this.d.plans.issue(sessionId, 'pr', fingerprint, { visibility: vis, repo: String(info.nameWithOwner ?? ''), defaultBranch, pushed, openPr: open?.info.number });
    return {
      repo: String(info.nameWithOwner ?? ''), visibility: vis, url: remoteUrl, base, bases, head, pushed, commits, title, body, key,
      draft: this.setting(draftKey(s.projectId)) === '1', token, ...(open ? { openPr: open.info.number } : {}),
    };
  }

  /**
   * ticket 1934: the open pull request a push of `head` goes to. The one stored for the chat counts only when it is for this branch (a
   * shared folder may have moved on); else the branch's own open one. Null = a new one is opened.
   */
  private async openFor(folder: string, stored: number | null, head: string): Promise<PrView | null> {
    if (stored === null) return null;
    const known = await this.view(folder, stored);
    if (known?.info.state === 'OPEN' && known.branch === head) return known;
    const own = await this.view(folder, null);
    return own?.info.state === 'OPEN' && own.branch === head ? own : null;
  }

  // ---- pr.create ----------------------------------------------------------------------------------------------------------------

  async create(p: PrCreateParams): Promise<PrInfo> {
    const s = this.d.host.session(p.sessionId);
    const repo = await this.d.core.repo(s.cwd);
    const head = await this.d.core.branch(repo.folder);
    if (head === null) throw conflict(SHIP_HOST.copy.detached);
    const remoteUrl = await this.d.core.remoteUrl(repo.folder);
    if (remoteUrl === null) throw conflict(SHIP_HOST.copy.noRemote);
    // 1. A plan the host issued that still matches this branch, commit and remote. A forged, stale or used token stops here.
    const plan = await this.d.plans.check<{ visibility: PrPlan['visibility']; defaultBranch: string | null; openPr?: number }>(p.sessionId, 'pr', p.planToken, () => this.prFingerprint(repo, head, remoteUrl));
    const defaultBranch = plan.data.defaultBranch ?? await this.d.core.defaultBranch(repo.folder);
    // 2. Never from a protected branch.
    if (isProtectedBranch(head, defaultBranch)) throw conflict(SHIP_HOST.copy.onProtectedHead(head));
    // 3. A public repository is High risk: the owner passed Review and the hold.
    const decision = shipDecision('open-pr', { 'public-repo': plan.data.visibility === 'public' });
    if (decision.hold && p.confirmPublic !== true) throw conflict(SHIP_HOST.copy.publicNeeded);
    const row = this.d.store.get(p.sessionId);
    const open = await this.openFor(repo.folder, row?.prNumber ?? null, head);
    // ticket 1934: the sheet that said "Push to PR #n" showed no title, base or description, so it never opens a new pull request.
    if (plan.data.openPr !== undefined && open?.info.number !== plan.data.openPr) throw conflict(SHIP_HOST.copy.prGone);
    // 4. A new pull request's title carries a ticket key unless the owner chose to open without one. IDX never makes one up.
    if (open === null && p.allowNoKey !== true && !SHIP_HOST.keyAtStart.test(p.title)) throw conflict(SHIP_HOST.copy.keyNeeded);
    if (p.base === head) throw invalid(SHIP_HOST.copy.noCommits);

    const run = this.d.runner;
    let info: PrInfo;
    const createArgs = ['pr', 'create', '--base', p.base, '--head', head, '--title', p.title, '--body-file', '-', ...(p.draft ? ['--draft'] : [])];
    try {
      // The pull-request command is checked BEFORE anything is pushed: a title with a newline, a bad base or a protected head is refused with nothing sent.
      if (open === null) assertShipGhAllowed(createArgs);
      // Push (unless the branch is already pushed and up to date).
      const remote = await run.git(repo.folder, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${head}`]);
      if (!(remote.code === 0 && remote.stdout.trim() === repo.head)) {
        const push = await run.git(repo.folder, ['push', '-u', 'origin', head], { ctx: { defaultBranch } });
        if (push.code !== 0) throw conflict(pushWords(push));
        // The owner pushed from IDX: the hold on the agent's own pushes ends here (spec 6.5 #2).
        this.d.store.set(p.sessionId, { pushedAt: this.d.now(), branch: head, shipHold: false });
      } else if (row?.shipHold === true) this.d.store.set(p.sessionId, { shipHold: false });
      if (open !== null) {
        // A fix pushed to a PR that is already open: nothing to create.
        info = open.info;
      } else {
        const created = await run.gh(repo.folder, createArgs, { stdin: p.body });
        if (created.code !== 0) throw conflict(ghWords(created));
        const m = /\/pull\/([0-9]+)/.exec(created.stdout);
        const number = m ? Number(m[1]) : null;
        const seen = await this.view(repo.folder, number);
        info = seen?.info ?? (number !== null ? { number, state: 'OPEN', checks: 'none', draft: p.draft, url: /https:\/\/\S+/.exec(created.stdout)?.[0] ?? null } : (() => { throw conflict(REVIEW.copy.ship.ghError(created.stdout || created.stderr)); })());
      }
    } catch (e) { notAllowed(e); }
    const now = this.d.now();
    const newPr = row?.prNumber !== info.number;
    this.d.store.set(p.sessionId, {
      prNumber: info.number, prUrl: info.url, base: p.base, pushedAt: this.d.store.get(p.sessionId)?.pushedAt ?? now, branch: head,
      ...(newPr ? { fixSends: 0, fixSentAt: null, notifiedSha: null } : {}), lastChecksJson: JSON.stringify({ pr: info, checks: [], sha: repo.head }),
    });
    this.readAt.set(p.sessionId, now);
    this.remember(baseKey(s.projectId), p.base);
    this.remember(draftKey(s.projectId), p.draft ? '1' : '0');
    this.d.plans.consume(p.sessionId, 'pr', plan.token);
    this.d.broadcast('pr', { type: 'pr', sessionId: p.sessionId, pr: info, checks: [] });
    this.track(p.sessionId, info.number, now);
    this.d.log(`ship: PR #${info.number} for ${p.sessionId} (${head} to ${p.base})`);
    return info;
  }

  // ---- pr.checks and the poller -------------------------------------------------------------------------------------------------

  /**
   * The PR and its checks as last read; null = no PR. A read older than `freshMs` is answered at once and repeated behind it (the `pr` event
   * brings what changed): this is only asked for a chat being looked at. Reads gh directly when nothing is known (a PR opened by hand).
   */
  async checks(sessionId: string): Promise<PrChecksResult | null> {
    const row = this.d.store.get(sessionId);
    const cached = parseChecks(row?.lastChecksJson ?? null);
    if (cached !== null) {
      if (cached.pr.state === 'OPEN' && !this.tracked.has(sessionId) && row?.prNumber != null && (row.pushedAt === null || this.d.now() - row.pushedAt < REVIEW.checks.stopAfterMs)) this.track(sessionId, row.prNumber, row.pushedAt ?? this.d.now());
      this.reread(sessionId);
      return cached;
    }
    const s = this.d.host.session(sessionId);
    let repo: Repo;
    try { repo = await this.d.core.repo(s.cwd); } catch { return null; }
    const v = await this.view(repo.folder, null);
    if (v === null || v.info.state !== 'OPEN') return null;
    const c = await this.readChecks(repo.folder, v.info.number);
    const checks = 'checks' in c ? c.checks : [];
    const info = { ...v.info, checks: checksSummary(checks, undefined) === 'none' ? v.info.checks : checksSummary(checks, undefined) };
    this.d.store.set(sessionId, { prNumber: info.number, prUrl: info.url, lastChecksJson: JSON.stringify({ pr: info, checks, sha: v.sha }), pushedAt: this.d.store.get(sessionId)?.pushedAt ?? this.d.now() });
    this.readAt.set(sessionId, this.d.now());
    this.track(sessionId, info.number, this.d.now());
    return { pr: info, checks };
  }

  /** ticket 1967: the chat's turn ended (the agent may have pushed): read its pull request now, however recent the last read. */
  turnEnded(sessionId: string): void {
    if (this.d.store.get(sessionId)?.prNumber != null) this.reread(sessionId, true);
  }

  /** ticket 1967: ask gh again about a cached pull request; an open chat asks at most once a minute. */
  private reread(sessionId: string, turnEnd = false): void {
    if (this.rereading.has(sessionId)) { if (turnEnd) this.again.add(sessionId); return; }
    const last = this.readAt.get(sessionId);
    if (!turnEnd && last !== undefined && this.d.now() - last < REVIEW.checks.freshMs) return;
    this.readAt.set(sessionId, this.d.now());
    this.rereading.add(sessionId);
    void this.readAgain(sessionId)
      .catch((err: unknown) => this.d.log(`ship: re-read of ${sessionId} failed`, err))
      .finally(() => {
        this.rereading.delete(sessionId);
        if (this.again.delete(sessionId)) this.reread(sessionId, true);
      });
  }

  /**
   * A read gh could not answer changes nothing. A merged or closed PR also looks for a newer open one from the same head branch: the folder
   * may be shared and on another branch by now, and that pull request is not this chat's.
   */
  private async readAgain(sessionId: string): Promise<void> {
    const s = this.d.host.session(sessionId);
    const number = this.d.store.get(sessionId)?.prNumber;
    if (s.archived || number == null) return;
    const repo = await this.d.core.repo(s.cwd);
    let v = await this.view(repo.folder, number);
    if (v === null) return;
    if (v.info.state !== 'OPEN') {
      const own = await this.view(repo.folder, null);
      if (own?.info.state === 'OPEN' && own.branch === v.branch) v = own;
    }
    const c = await this.readChecks(repo.folder, v.info.number);
    if ('error' in c) return;
    const row = this.d.store.get(sessionId);
    // A pull request opened from IDX while gh was answering wins over this older read.
    if (row === null || row === undefined || row.prNumber !== number) return;
    const info: PrInfo = { ...v.info, checks: checksSummary(c.checks, undefined) === 'none' ? v.info.checks : checksSummary(c.checks, undefined) };
    const newPr = row.prNumber !== info.number;
    const moved = info.state === 'OPEN' && (newPr || this.moved(row.lastChecksJson, v.sha));
    const before = parseChecks(row.lastChecksJson);
    this.d.store.set(sessionId, {
      prNumber: info.number, prUrl: info.url, lastChecksJson: JSON.stringify({ pr: info, checks: c.checks, sha: v.sha }),
      ...(moved ? { pushedAt: this.d.now() } : {}), ...(newPr ? { fixSends: 0, fixSentAt: null, notifiedSha: null } : {}),
    });
    if (JSON.stringify([before?.pr, before?.checks]) !== JSON.stringify([info, c.checks])) this.d.broadcast('pr', { type: 'pr', sessionId, pr: info, checks: c.checks });
    if (info.state !== 'OPEN') this.stop(sessionId);
    else if (moved) this.track(sessionId, info.number, this.d.now());
  }

  /** The head commit is not the one last read: someone pushed (the agent's own `git push` included). */
  private moved(json: string | null, sha: string): boolean {
    if (sha === '') return false;
    if (json === null) return true;
    // A row stored before the commit was kept: unknown is not a push, or every old chat would ask for the person once after the update.
    try { const was = (JSON.parse(json) as { sha?: unknown }).sha; return was !== undefined && was !== sha; } catch { return true; }
  }

  /** Start (or restart) watching a PR. Only PRs of chats that IDX opened or found; at most `maxPolled` at once (the one pushed longest ago is dropped first). */
  track(sessionId: string, number: number, lastPushAt: number): void {
    this.tracked.set(sessionId, { sessionId, number, nextAt: this.d.now() + REVIEW.checks.pollMs, failures: 0, lastKey: this.tracked.get(sessionId)?.lastKey ?? '', lastPushAt });
    while (this.tracked.size > REVIEW.checks.maxPolled) {
      const oldest = [...this.tracked.values()].sort((a, b) => a.lastPushAt - b.lastPushAt)[0]!;
      this.tracked.delete(oldest.sessionId);
    }
    this.arm();
  }

  stop(sessionId: string): void { this.tracked.delete(sessionId); this.arm(); }
  polling(): string[] { return [...this.tracked.keys()]; }

  /** After a restart: watch again the PRs of chats that pushed within the last 6 hours. */
  resume(): void {
    for (const r of this.d.store.withPr()) {
      const cached = parseChecks(r.lastChecksJson);
      if (cached !== null && cached.pr.state !== 'OPEN') continue;
      if (r.pushedAt !== null && this.d.now() - r.pushedAt < REVIEW.checks.stopAfterMs) this.track(r.sessionId, r.prNumber!, r.pushedAt);
    }
  }

  private arm(): void {
    if (this.timer !== null) { this.t.clear(this.timer); this.timer = null; }
    if (this.tracked.size === 0) return;
    const at = Math.min(...[...this.tracked.values()].map((e) => e.nextAt));
    this.timerAt = at;
    this.timer = this.t.set(() => { this.timer = null; void this.tick(); }, Math.max(0, at - this.d.now()));
  }

  /** Poll every PR that is due, one at a time. Public so a test (or a window coming back) can drive it. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const e of [...this.tracked.values()]) {
        if (e.nextAt > this.d.now()) continue;
        await this.pollOne(e).catch((err: unknown) => this.d.log(`ship: poll of ${e.sessionId} failed`, err));
      }
    } finally { this.running = false; this.arm(); }
  }

  private async pollOne(e: Tracked): Promise<void> {
    const now = this.d.now();
    let cwd: string;
    // Stop: the chat is closed (archived or gone), or it is 6 hours since the last push (one last read if it still says running).
    try { const s = this.d.host.session(e.sessionId); if (s.archived) { this.tracked.delete(e.sessionId); return; } cwd = s.cwd; } catch { this.tracked.delete(e.sessionId); return; }
    const late = now - e.lastPushAt > REVIEW.checks.stopAfterMs;
    if (late) {
      this.tracked.delete(e.sessionId);
      if (parseChecks(this.d.store.get(e.sessionId)?.lastChecksJson ?? null)?.pr.checks !== 'pending') return;
    }
    this.readAt.set(e.sessionId, now);
    const view = await this.view(cwd, e.number);
    const checks = view === null ? null : await this.readChecks(cwd, e.number);
    if (view === null || (checks !== null && 'error' in checks)) {
      const fail = view === null ? this.lastFailure : (checks as { error: import('../git/git-run.js').RunResult }).error;
      e.failures += 1;
      if (e.failures >= REVIEW.checks.failuresBeforeStop) {
        this.tracked.delete(e.sessionId);
        const reason = fail !== null ? ghWords(fail) : SHIP_HOST.copy.noPr;
        const cached = parseChecks(this.d.store.get(e.sessionId)?.lastChecksJson ?? null);
        this.d.broadcast('pr', { type: 'pr', sessionId: e.sessionId, pr: cached?.pr ?? null, checks: cached?.checks ?? [], unavailable: REVIEW.copy.checksList.unavailable(reason) });
        return;
      }
      // Back off: the wait doubles with each failure in a row.
      e.nextAt = now + Math.min(SHIP_HOST.backoffMaxMs, REVIEW.checks.idlePollMs * 2 ** (e.failures - 1));
      return;
    }
    e.failures = 0;
    const list = (checks as { checks: PrCheck[] }).checks;
    const info: PrInfo = { ...view.info, checks: checksSummary(list, undefined) === 'none' ? view.info.checks : checksSummary(list, undefined) };
    const key = JSON.stringify({ info, list, sha: view.sha });
    if (this.moved(this.d.store.get(e.sessionId)?.lastChecksJson ?? null, view.sha)) {
      e.lastPushAt = now;
      this.d.store.set(e.sessionId, { pushedAt: now });
    }
    if (key !== e.lastKey) {
      e.lastKey = key;
      this.d.store.set(e.sessionId, { lastChecksJson: JSON.stringify({ pr: info, checks: list, sha: view.sha }) });
      this.d.broadcast('pr', { type: 'pr', sessionId: e.sessionId, pr: info, checks: list });
      const bad = failing(list);
      const row = this.d.store.get(e.sessionId);
      if (info.state === 'OPEN' && bad.length > 0 && !pending(list) && view.sha !== '' && row?.notifiedSha !== view.sha) {
        this.d.store.set(e.sessionId, { notifiedSha: view.sha });
        try { this.d.notify?.({ sessionId: e.sessionId, number: e.number, failing: bad.length, sha: view.sha }); } catch (err) { this.d.log('ship: notify failed', err); }
      }
    }
    if (info.state !== 'OPEN') { this.tracked.delete(e.sessionId); return; }              // merged or closed
    if (list.length > 0 && !pending(list)) {                                              // every check completed
      if (list.every((c) => c.bucket === 'pass' || c.bucket === 'skipping')) this.d.store.set(e.sessionId, { fixSends: 0 });
      // Keep looking while the PR is open, at the slow rate and inside the same stop limits (merged, closed, archived, 6 hours, 3 failures):
      // a check that passed can fail later, and a new push starts new checks.
      e.nextAt = now + JIRA_LINKS.gh.pollMs;
      return;
    }
    // Something is pending (or no check has appeared yet). No check yet: the slow PR-state interval.
    // A pending check: the fast interval for at most one pull request — the visible, focused chat.
    // If several chats report visible, the lowest session id wins; every other polled pull request waits `idlePollMs`.
    e.nextAt = now + (list.length === 0 ? JIRA_LINKS.gh.pollMs : this.fastPoll(e.sessionId) ? REVIEW.checks.pollMs : REVIEW.checks.idlePollMs);
  }

  /** True only for the single visible, focused chat among the pull requests being polled. */
  private fastPoll(sessionId: string): boolean {
    if (!this.d.host.visible(sessionId)) return false;
    const visible = [...this.tracked.keys()].filter((id) => this.d.host.visible(id)).sort();
    return visible[0] === sessionId;
  }

  // ---- pr.failureReport / pr.sendFailure / pr.rerunFailed / pr.shipHold ---------------------------------------------------------

  async failureReport(sessionId: string): Promise<{ text: string; failing: number }> {
    const { view, checks, cwd } = await this.readNow(sessionId);
    const bad = failing(checks);
    if (bad.length === 0) return { text: '', failing: 0 };
    let budget = REVIEW.checks.logChars;
    const logs = new Map<string, string>();
    const failed = [];
    for (const c of bad) {
      const run = SHIP_HOST.runLink.exec(c.link)?.[1];
      let log: string | undefined;
      if (run !== undefined && !logs.has(run) && budget > 0) {
        const r = await this.d.runner.gh(cwd, ['run', 'view', run, '--log-failed']);
        let text = r.code === 0 ? lastLines(r.stdout, REVIEW.checks.logLines) : '';
        if (text.length > budget) text = `…${text.slice(text.length - budget + 1)}`;
        logs.set(run, text);
        budget -= text.length;
        log = text;
      }
      failed.push({ name: c.workflow !== '' && c.workflow !== c.name ? `${c.workflow} / ${c.name}` : c.name, state: c.state.toLowerCase(), link: c.link, ...(log !== undefined && log !== '' ? { log } : {}) });
    }
    return { text: REVIEW.copy.failureReport({ number: view.info.number, title: view.title, branch: view.branch, sha: view.sha.slice(0, 7), total: checks.length, failed }), failing: bad.length };
  }

  /** Sends the report to the agent as one queued message (the owner pressed). From the 3rd send for one PR the owner confirms first. */
  async sendFailure(sessionId: string, confirmThird: boolean, alsoText?: string): Promise<{ messageId: string }> {
    const report = await this.failureReport(sessionId);
    if (report.failing === 0) throw conflict(SHIP_HOST.copy.noFailing);
    const row = this.d.store.get(sessionId);
    const current = parseChecks(row?.lastChecksJson ?? null)?.pr.number ?? row?.prNumber ?? null;
    const sendNumber = (current !== null && row?.prNumber === current ? row.fixSends : 0) + 1;
    const decision = shipDecision('send-failure', { sendNumber });
    if (decision.asks && !confirmThird) throw conflict(SHIP_HOST.copy.thirdSendNeeded(sendNumber));
    // The guard goes on BEFORE the message: a fast push from the fix turn must already be held.
    this.d.store.set(sessionId, { shipHold: true, fixSends: sendNumber, fixSentAt: this.d.now() });
    try {
      return await this.d.host.send(sessionId, { text: alsoText ? `${report.text}\n\n${alsoText}` : report.text, delivery: 'queue' });
    } catch (e) {
      this.d.store.set(sessionId, { shipHold: row?.shipHold === true, fixSends: row?.fixSends ?? 0, fixSentAt: row?.fixSentAt ?? null });
      throw e;
    }
  }

  /** `gh run rerun <id> --failed` for each failing check's run, once, on the owner's press. Spends GitHub Actions minutes. */
  async rerunFailed(sessionId: string): Promise<void> {
    const { checks, cwd, view } = await this.readNow(sessionId);
    const runs = [...new Set(failing(checks).map((c) => SHIP_HOST.runLink.exec(c.link)?.[1]).filter((r): r is string => r !== undefined))];
    if (runs.length === 0) throw conflict(SHIP_HOST.copy.nothingToRerun);
    for (const run of runs) {
      const r = await this.d.runner.gh(cwd, ['run', 'rerun', run, '--failed']);
      if (r.code !== 0) throw conflict(ghWords(r));
    }
    this.track(sessionId, view.info.number, this.d.now());
  }

  shipHold(sessionId: string, on: boolean): void {
    this.d.host.session(sessionId);
    this.d.store.set(sessionId, { shipHold: on });
  }
}

/** Whether the failure of a read is a thing the owner can act on (gh missing, signed out, no GitHub, no network) rather than "no PR here". */
function ghWordsKnown(r: import('../git/git-run.js').RunResult): boolean {
  return r.missing || r.timedOut || /gh auth login|not logged in|none of the git remotes|could not resolve|error connecting|http 401/i.test(`${r.stderr}${r.stdout}`);
}

function parseChecks(json: string | null): PrChecksResult | null {
  if (json === null) return null;
  try {
    const v = JSON.parse(json) as { pr?: PrInfo; checks?: PrCheck[]; unavailable?: string };
    if (!v.pr || typeof v.pr.number !== 'number') return null;
    return { pr: v.pr, checks: Array.isArray(v.checks) ? v.checks : [], ...(v.unavailable === undefined ? {} : { unavailable: v.unavailable }) };
  } catch { return null; }
}


export { suggestedBranch };
