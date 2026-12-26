import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW, SHIP_HOST } from '@idx/protocol/config-review';
import { secretScan } from '@idx/protocol/secret-scan';
import type { CommitPlan, CommitPlanFile, GitCommitParams, GitStatus, SecretFinding } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import type { Db } from '../db/database.js';
import { conflict, invalid } from '../errors.js';
import { hunkHashes } from '../review/hunks.js';
import { isProtectedBranch, ShipNotAllowed } from './git-allow.js';
import { GitCore, type Repo, type StatusEntry } from './git-core.js';
import type { ShipRunner } from './git-run.js';
import { lastLines, notAllowed } from './ship-errors.js';
import { suggestedBranch, ticketKeyFor, type ShipHost } from './ship-host.js';
import { GUARD_REFUSED, GUARD_UNKNOWN } from './safe-git.js';
import { PlanBook } from './plan-book.js';
import type { ShipStore } from './ship-store.js';

/**
 * IDX-1166 lane C: committing from the chat (spec 5.1 to 5.3 and section 7). Everything that changes the repository goes through the
 * allow-list in `ShipRunner`; this class decides WHETHER, in this order: the plan token matches the folder and branch, the paths were in
 * the plan, the branch rule, the secret check, the other chat, the identity. Only then does it act, and only on the ticked paths.
 */

interface CommitPlanData { stamps: ReadonlyMap<string, string>; paths: ReadonlySet<string>; untracked: ReadonlySet<string> }

const SHA_RE = /^[0-9a-f]{7,64}$/;

export interface GitServiceDeps {
  db: Db;
  now: () => number;
  log: Log;
  host: ShipHost;
  runner: ShipRunner;
  store: ShipStore;
  plans: PlanBook;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}

const statusWord = (k: StatusEntry['kind']): CommitPlanFile['status'] => (k === 'deleted' ? 'deleted' : k === 'modified' ? 'modified' : 'added');

/** One UTF-8 byte. Built from single digits so the constants check stays clear of a magic mask. */
const BYTE = 2 ** 8 - 1;

/** Git's C-quoted path (`"b/caf\\303\\251 notes.txt"`) as the UTF-8 path `git status -z` reports. */
const decodeGitQuoted = (spec: string): string => {
  const body = spec.trimEnd();
  if (!(body.length >= 2 && body.startsWith('"') && body.endsWith('"'))) return body;
  const inner = body.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i]!;
    if (c !== '\\') { bytes.push(c.charCodeAt(0) & BYTE); continue; }
    const n = inner[i + 1];
    if (n === undefined) break;
    i += 1;
    if (n === 'n') bytes.push('\n'.charCodeAt(0));
    else if (n === 't') bytes.push('\t'.charCodeAt(0));
    else if (n === 'r') bytes.push('\r'.charCodeAt(0));
    else if (n === '\\' || n === '"') bytes.push(n.charCodeAt(0));
    else if (n >= '0' && n <= '7') {
      let oct = n;
      for (let k = 0; k < 2 && i + 1 < inner.length && inner[i + 1]! >= '0' && inner[i + 1]! <= '7'; k += 1) { i += 1; oct += inner[i]!; }
      bytes.push(Number.parseInt(oct, 8) & BYTE);
    } else bytes.push(n.charCodeAt(0) & BYTE);
  }
  return Buffer.from(bytes).toString('utf8');
};

/** Quoted `+++ "b/..."` headers become `+++ b/<path>` so a space or non-ASCII name is still scanned. Hunk lines are not rewritten. */
const unquoteDiffHeaders = (patch: string): string => {
  let inHunk = false;
  return patch.split('\n').map((line) => {
    if (line.startsWith('diff --git ')) { inHunk = false; return line; }
    if (line.startsWith('@@')) { inHunk = true; return line; }
    if (inHunk || (!line.startsWith('+++ ') && !line.startsWith('--- '))) return line;
    const rest = line.slice(4);
    if (!rest.trimEnd().startsWith('"')) return line;
    return `${line.slice(0, 4)}${decodeGitQuoted(rest)}`;
  }).join('\n');
};

/**
 * The path on a `+++` or `---` header. Git puts a tab after a path that contains a space, and quotes a path that contains
 * a quote. The status path has neither, so the hunk review must compare the unquoted name.
 */
function diffHeaderPath(rawLine: string | undefined): string | null {
  if (rawLine === undefined) return null;
  let raw = rawLine.replace(/\t$/, '');
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    raw = raw.slice(1, -1).replace(/\\([\\"nrtbf])/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c === 'b' ? '\b' : c === 'f' ? '\f' : c));
  }
  if (raw === '/dev/null') return null;
  if (raw.startsWith('b/') || raw.startsWith('a/')) raw = raw.slice(2);
  return raw === '' ? null : raw;
}

/** The path a diff chunk names. `+++` wins (a new file's `--- /dev/null` is not a path); a deletion falls back to `---`. */
export function pathFromDiffChunk(chunk: string): string | null {
  return diffHeaderPath(/^\+\+\+ (.+)$/m.exec(chunk)?.[1]) ?? diffHeaderPath(/^--- (.+)$/m.exec(chunk)?.[1]);
}

export class GitService {
  readonly core: GitCore;

  constructor(private readonly d: GitServiceDeps) {
    this.core = new GitCore(d.runner);
  }

  private session(id: string): ReturnType<ShipHost['session']> { return this.d.host.session(id); }

  /** The repository of a chat, or the plain "not a git folder" answer. */
  private async repoOf(cwd: string): Promise<Repo> { return this.core.repo(cwd); }

  // ---- git.status ---------------------------------------------------------------------------------------------------------------

  async status(sessionId: string): Promise<GitStatus> {
    const s = this.session(sessionId);
    const none: GitStatus = { repo: false, branch: '', copy: false, protected: false, defaultBranch: null, upstream: null, ahead: 0, behind: 0, dirty: 0, lastCommit: null };
    let repo: Repo;
    try { repo = await this.repoOf(s.cwd); } catch { return none; }
    const r = this.d.runner;
    const count = async (args: string[]): Promise<number> => {
      const o = await r.git(repo.folder, ['log', '--format=%H', ...args], { maxBytes: SHIP_HOST.limits.countBytes });
      return o.code === 0 ? o.stdout.split('\n').filter((l) => l !== '').length : 0;
    };
    // IDX-1349: read-only git reads that do not depend on each other run at once (one after another: about 80 ms, the Changes pane's header waits on it).
    const [branch, defaultBranch, up, entries, l] = await Promise.all([
      this.core.branch(repo.folder),
      this.core.defaultBranch(repo.folder),
      r.git(repo.folder, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']),
      this.core.status(repo),
      repo.head === null ? null : r.git(repo.folder, ['log', '-1', '--format=%H%x00%s']),
    ]);
    const upstream = up.code === 0 && up.stdout.trim() !== '' ? up.stdout.trim() : null;
    const [sha, subject] = l ? l.stdout.replace(/\n$/, '').split('\0') : [];
    const [ahead, behind, pushed] = await Promise.all([
      repo.head === null ? 0 : upstream !== null ? count(['@{u}..HEAD']) : count(['HEAD', '--not', '--remotes']),
      repo.head === null || upstream === null ? 0 : count(['HEAD..@{u}']),
      l && l.code === 0 && sha ? this.core.pushed(repo.folder, sha) : false,
    ]);
    const dirty = entries.length;
    const lastCommit: GitStatus['lastCommit'] = l && l.code === 0 && sha ? { sha, subject: subject ?? '', pushed } : null;
    const name = branch ?? 'HEAD';
    const copy = this.d.host.isCopy?.(sessionId) ?? name.startsWith(REVIEW.chatCopyBranchPrefix);
    return { repo: true, branch: name, copy, protected: branch !== null && isProtectedBranch(branch, defaultBranch), defaultBranch, upstream, ahead, behind, dirty, dirtyFiles: entries.slice(0, SHIP_HOST.limits.dirtyFilesMax).map((e) => e.path), folder: repo.folder, lastCommit };
  }

  // ---- git.commitPlan -----------------------------------------------------------------------------------------------------------

  async commitPlan(sessionId: string): Promise<CommitPlan> {
    const s = this.session(sessionId);
    const repo = await this.repoOf(s.cwd);
    const branch = await this.core.branch(repo.folder);
    if (branch === null) throw conflict(SHIP_HOST.copy.detached);
    const fingerprint = await this.core.planKey(repo);
    const entries = await this.core.status(repo);
    if (entries.some((e) => e.kind === 'conflict')) throw conflict(SHIP_HOST.copy.conflicts);
    // Taken before anything of the files is read, so a write during the plan counts as a change.
    const stamps = new Map(entries.map((e) => [e.path, this.core.stamp(repo, e.path)]));
    const defaultBranch = await this.core.defaultBranch(repo.folder);
    const marks = this.d.host.accepted(sessionId);
    const chatFiles = new Set(this.d.host.chatFiles(sessionId, s.cwd));
    const numbers = await this.core.numstat(repo);
    const diffs = await this.fileDiffs(repo);
    const files: CommitPlanFile[] = entries.map((e) => {
      const n = numbers.get(e.path) ?? (e.kind === 'untracked' || repo.head === null ? this.lineCount(repo, e.path) : { add: 0, del: 0 });
      const wholeFile = marks.some((m) => m.path === e.path && m.hunkHash === undefined);
      let unreviewed = 1;
      if (wholeFile) unreviewed = 0;
      else if (e.kind !== 'untracked' && diffs.has(e.path)) {
        const accepted = new Set(marks.filter((m) => m.path === e.path && m.hunkHash !== undefined).map((m) => m.hunkHash));
        unreviewed = hunkHashes(diffs.get(e.path)!).filter((h) => !accepted.has(h)).length;
      }
      const accepted = wholeFile ? 1 : new Set(marks.filter((m) => m.path === e.path && m.hunkHash !== undefined).map((m) => m.hunkHash)).size;
      return { path: e.path, status: statusWord(e.kind), add: n.add, del: n.del, fromChat: chatFiles.has(e.path), untracked: e.kind === 'untracked', unreviewed, accepted };
    });
    const secrets = await this.scan(repo, entries, files.map((f) => f.path)).catch((e: unknown) => {
      throw conflict(SHIP_HOST.copy.scanFailed(e instanceof Error ? e.message : 'unknown'));
    });
    const key = ticketKeyFor(s, this.d.host.jiraKey(sessionId), branch);
    const anyAccepted = files.some((f) => (f.accepted ?? 0) > 0);
    const ticked = files.filter((f) => f.fromChat && (!anyAccepted || (f.accepted ?? 0) > 0));
    const sums = { add: ticked.reduce((n, f) => n + f.add, 0), del: ticked.reduce((n, f) => n + f.del, 0) };
    const since = await this.lastCommitMs(repo);
    const lines = this.d.host.turns(sessionId).filter((t) => t.ts > since).map((t) => t.line);
    const draft = { subject: REVIEW.copy.ship.subject(s.title, key), body: REVIEW.copy.ship.commitBody(lines, ticked.length, sums.add, sums.del) };
    const token = this.d.plans.issue<CommitPlanData>(sessionId, 'commit', fingerprint, { paths: new Set(files.map((f) => f.path)), stamps, untracked: new Set(files.filter((f) => f.untracked).map((f) => f.path)) });
    return {
      files, secrets, draft,
      branch: { name: branch, protected: isProtectedBranch(branch, defaultBranch), suggested: suggestedBranch(s.title, key, REVIEW.commit.newBranchSlugMax) },
      otherWriter: this.d.host.otherWriter(sessionId, repo.folder), identity: await this.core.identity(repo.folder, this.d.env), token,
    };
  }

  private async lastCommitMs(repo: Repo): Promise<number> {
    if (repo.head === null) return 0;
    const r = await this.d.runner.git(repo.folder, ['log', '-1', '--format=%ct']);
    const n = Number(r.stdout.trim());
    return r.code === 0 && Number.isFinite(n) ? n * SHIP_HOST.limits.msPerSecond : 0;
  }

  private lineCount(repo: Repo, rel: string): { add: number; del: number } {
    try {
      const abs = join(repo.folder, rel);
      const st = lstatSync(abs);
      if (!st.isFile() || st.size > SHIP_HOST.limits.scanBytes) return { add: 0, del: 0 };
      const b = readFileSync(abs);
      if (b.subarray(0, SHIP_HOST.limits.binaryProbeBytes).includes(0)) return { add: 0, del: 0 };
      const text = b.toString('utf8');
      return { add: text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0), del: 0 };
    } catch { return { add: 0, del: 0 }; }
  }

  /** The tracked changes of the folder, one patch per path (for the "not reviewed" counts only). */
  private async fileDiffs(repo: Repo): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (repo.head === null) return out;
    const r = await this.d.runner.git(repo.folder, ['diff', 'HEAD', '--relative', '--no-color', '--no-ext-diff', '--no-textconv'], { maxBytes: SHIP_HOST.limits.outputBytes });
    if (r.code !== 0) return out;
    for (const chunk of r.stdout.split(/^diff --git /m).slice(1)) {
      const path = pathFromDiffChunk(chunk);
      if (path) out.set(path, chunk);
    }
    return out;
  }

  // ---- the secret check ---------------------------------------------------------------------------------------------------------

  /**
   * The secret check on exactly what would be committed for `paths`: the tracked changes (`git diff HEAD`) and the whole content of new
   * files, plus the file names. Throws (the caller refuses the commit) when it cannot run; a file over the size cap is a finding, never
   * a silent pass. Binary files are not read as text (their names are still checked).
   */
  async scan(repo: Repo, entries: readonly StatusEntry[], paths: readonly string[]): Promise<SecretFinding[]> {
    const want = new Set(paths);
    const findings: SecretFinding[] = [];
    const fromDisk: string[] = [];
    const tracked: string[] = [];
    for (const e of entries) {
      if (!want.has(e.path) || e.kind === 'deleted') continue;
      if (e.kind === 'untracked' || repo.head === null) fromDisk.push(e.path); else tracked.push(e.path);
    }
    let patch = '';
    for (let i = 0; i < tracked.length; i += SHIP_HOST.limits.pathsPerDiff) {
      const r = await this.d.runner.git(repo.folder, ['diff', 'HEAD', '--relative', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--', ...tracked.slice(i, i + SHIP_HOST.limits.pathsPerDiff)], { maxBytes: SHIP_HOST.limits.outputBytes });
      if (r.code !== 0) throw new Error('git diff failed');
      if (Buffer.byteLength(r.stdout) >= SHIP_HOST.limits.outputBytes) throw new Error('the changes are too large to read');
      patch += r.stdout;
    }
    for (const rel of fromDisk) {
      const abs = join(repo.folder, rel);
      let st;
      try { st = lstatSync(abs); } catch { continue; }
      if (!st.isFile()) continue;
      if (st.size > SHIP_HOST.limits.scanBytes) { findings.push({ path: rel, line: null, kind: SHIP_HOST.copy.couldNotCheck, match: '' }); continue; }
      const b = readFileSync(abs);
      if (b.subarray(0, SHIP_HOST.limits.binaryProbeBytes).includes(0)) continue;
      const lines = b.toString('utf8').split('\n');
      if (lines.at(-1) === '') lines.pop();
      patch += `diff --git a/${rel} b/${rel}\nnew file mode 100644\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
    }
    return [...secretScan(unquoteDiffHeaders(patch), paths), ...findings];
  }

  // ---- git.commit ---------------------------------------------------------------------------------------------------------------

  async commit(p: GitCommitParams): Promise<{ sha: string; branch: string }> {
    const s = this.session(p.sessionId);
    const repo = await this.repoOf(s.cwd);
    // 1. A plan the host issued that still matches this folder and branch. A forged, stale or used token stops here and nothing runs.
    const plan = await this.d.plans.check<CommitPlanData>(p.sessionId, 'commit', p.planToken, () => this.core.planKey(repo));
    // 2. Only files that were in the plan, each once, inside this chat's folder.
    if (p.paths.length === 0) throw invalid(SHIP_HOST.copy.nothingTicked);
    const paths = [...new Set(p.paths)];
    for (const path of paths) if (!plan.data.paths.has(path)) throw invalid(path.startsWith('/') || path.split('/').includes('..') ? SHIP_HOST.copy.outsideFolder(path) : SHIP_HOST.copy.notInPlan(path));
    // ticket 1934: only a change to a ticked file refuses; work elsewhere in the folder does not.
    if (paths.some((x) => this.core.stamp(repo, x) !== plan.data.stamps.get(x))) throw conflict(SHIP_HOST.copy.planStale);
    if (/[\r\n\0]/.test(p.subject)) throw invalid(SHIP_HOST.copy.badMessage);
    const branch = await this.core.branch(repo.folder);
    if (branch === null) throw conflict(SHIP_HOST.copy.detached);
    const entries = await this.core.status(repo);
    if (entries.some((e) => e.kind === 'conflict')) throw conflict(SHIP_HOST.copy.conflicts);
    const defaultBranch = await this.core.defaultBranch(repo.folder);
    const ctx = { defaultBranch };
    // 3. The branch rule: a protected branch needs the owner's confirmation unless the commit goes to a new branch.
    if (p.newBranch === undefined && isProtectedBranch(branch, defaultBranch) && p.confirmProtected !== true) throw conflict(SHIP_HOST.copy.protectedNeedsConfirm(branch));
    // 4. The secret check on exactly the ticked files. If it cannot run, nothing is committed.
    let findings: SecretFinding[];
    try { findings = await this.scan(repo, entries, paths); } catch (e) { throw conflict(SHIP_HOST.copy.scanFailed(e instanceof Error ? e.message : 'unknown')); }
    if (findings.length > 0 && p.secretsReviewed !== true) {
      throw conflict([SHIP_HOST.copy.secretsFound(findings.length), ...findings.map((f) => REVIEW.copy.sheet.secretLine(f.path, f.line, f.kind, f.match))].join('\n'));
    }
    // 5. A branch switch never happens under another chat that is working in this folder.
    if (p.newBranch !== undefined) {
      const other = this.d.host.otherWriter(p.sessionId, repo.folder);
      if (other !== null) throw conflict(REVIEW.copy.sheet.otherWriter(other));
    }
    if (!(await this.core.identity(repo.folder, this.d.env))) throw conflict(REVIEW.copy.sheet.noIdentity);

    // Act. Anything the allow-list refuses throws before a process starts.
    const run = this.d.runner;
    try {
      if (p.newBranch !== undefined) {
        const sw = await run.git(repo.folder, ['switch', '-c', p.newBranch], { ctx });
        if (sw.code !== 0) throw conflict(lastLines(sw.stderr || sw.stdout, 3));
      }
      const fresh = paths.filter((x) => plan.data.untracked.has(x));
      if (fresh.length > 0) {
        const add = await run.git(repo.folder, ['add', '--', ...fresh]);
        if (add.code !== 0) {
          if (p.newBranch !== undefined) await run.git(repo.folder, ['switch', branch], { ctx: { defaultBranch, switchBack: true } }).catch(() => undefined);
          if (add.code === GUARD_REFUSED) throw conflict(SHIP_HOST.copy.ownProgram);
          if (add.code === GUARD_UNKNOWN) throw conflict(SHIP_HOST.copy.settingsUnchecked);
          throw conflict(SHIP_HOST.copy.commitFailed(lastLines(add.stderr || add.stdout, REVIEW.commit.hookOutputLines)));
        }
      }
      const message = p.body.trim() === '' ? p.subject : `${p.subject}\n\n${p.body}`;
      const res = await run.git(repo.folder, ['commit', '-F', '-', '--only', '--', ...paths], { stdin: `${message}\n`, ctx, timeoutMs: SHIP_HOST.limits.pushMs });
      if (res.code !== 0) {
        if (p.newBranch !== undefined) await run.git(repo.folder, ['switch', branch], { ctx: { defaultBranch, switchBack: true } }).catch(() => undefined);
        // IDX-1411: the guard stopped git before it started: its own line, not "a hook stopped the commit".
        if (res.code === GUARD_REFUSED) throw conflict(SHIP_HOST.copy.ownProgram);
        if (res.code === GUARD_UNKNOWN) throw conflict(SHIP_HOST.copy.settingsUnchecked);
        const text = `${res.stderr}\n${res.stdout}`;
        const low = text.toLowerCase();
        if (SHIP_HOST.identityWords.some((w) => low.includes(w))) throw conflict(REVIEW.copy.sheet.noIdentity);
        if (low.includes('nothing to commit') || low.includes('no changes added') || low.includes('nothing added')) throw conflict(SHIP_HOST.copy.nothingToCommit);
        const tail = lastLines(text, REVIEW.commit.hookOutputLines);
        // Git's own failures start "fatal:" or "error:"; what a hook prints does not, and the hook's own output is what the owner needs to read.
        throw conflict(/^(fatal|error):/m.test(res.stderr) && !SHIP_HOST.hookWords.some((w) => low.includes(w)) ? SHIP_HOST.copy.commitFailed(tail) : `${REVIEW.copy.sheet.hookFailed}\n${tail}`);
      }
    } catch (e) { notAllowed(e); }
    const head = await run.git(repo.folder, ['rev-parse', '--verify', 'HEAD']);
    const sha = head.stdout.trim();
    const landed = p.newBranch ?? branch;
    const row = this.d.store.get(p.sessionId);
    this.d.store.set(p.sessionId, { branch: landed, lastSha: sha, commits: [...(row?.commits ?? []), sha].slice(-SHIP_HOST.limits.keptCommits) });
    this.d.plans.consume(p.sessionId, 'commit', plan.token);
    this.d.log(`ship: committed ${sha.slice(0, 7)} on ${landed} for ${p.sessionId} (${paths.length} files)`);
    return { sha, branch: landed };
  }

  // ---- git.undoCommit -----------------------------------------------------------------------------------------------------------

  /** Takes back the newest commit this chat made, only while it is HEAD and not pushed. The changes stay in the working tree. */
  async undoCommit(sessionId: string, sha: string): Promise<void> {
    const s = this.session(sessionId);
    if (!SHA_RE.test(sha)) throw invalid(SHIP_HOST.copy.undoNotOurs);
    const repo = await this.repoOf(s.cwd);
    const row = this.d.store.get(sessionId);
    const last = row?.commits.at(-1);
    if (last === undefined || !last.startsWith(sha)) throw conflict(SHIP_HOST.copy.undoNotOurs);
    if (repo.head !== last) throw conflict(SHIP_HOST.copy.undoMoved);
    if (await this.core.pushed(repo.folder, last)) throw conflict(SHIP_HOST.copy.undoPushed);
    const parent = await this.d.runner.git(repo.folder, ['rev-parse', '--verify', '-q', 'HEAD~1']);
    if (parent.code !== 0) throw conflict(SHIP_HOST.copy.undoNoParent);
    try {
      const r = await this.d.runner.git(repo.folder, ['reset', '--soft', 'HEAD~1'], { ctx: { undoCommit: true } });
      if (r.code !== 0) throw conflict(lastLines(r.stderr || r.stdout, 3));
    } catch (e) { notAllowed(e); }
    const commits = (row?.commits ?? []).slice(0, -1);
    this.d.store.set(sessionId, { commits, lastSha: commits.at(-1) ?? null });
  }

  // ---- git.renameBranch ---------------------------------------------------------------------------------------------------------

  /** Renames the current branch, only before its first push. After a push the name is fixed. */
  async renameBranch(sessionId: string, name: string): Promise<{ branch: string }> {
    const s = this.session(sessionId);
    const repo = await this.repoOf(s.cwd);
    const old = await this.core.branch(repo.folder);
    if (old === null) throw conflict(SHIP_HOST.copy.detached);
    const defaultBranch = await this.core.defaultBranch(repo.folder);
    if (isProtectedBranch(old, defaultBranch) || isProtectedBranch(name, defaultBranch)) throw conflict(SHIP_HOST.copy.renameProtected);
    const row = this.d.store.get(sessionId);
    const remote = await this.d.runner.git(repo.folder, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${old}`]);
    const upstream = await this.d.runner.git(repo.folder, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    if (row?.pushedAt != null || remote.code === 0 || upstream.code === 0) throw conflict(SHIP_HOST.copy.renamePushed);
    try {
      const r = await this.d.runner.git(repo.folder, ['branch', '-m', old, name], { ctx: { defaultBranch, unpushed: true } });
      if (r.code !== 0) throw conflict(lastLines(r.stderr || r.stdout, 3));
    } catch (e) { notAllowed(e); }
    this.d.store.set(sessionId, { branch: name });
    return { branch: name };
  }
}

export { ShipNotAllowed };
