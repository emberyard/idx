// IDX-867 / IDX-1207: `pnpm check:pr` must judge the branch as CI will: on top of the newest BASE branch (CI tests the merge of the PR into its base).
// The base is a parameter, not a constant: pull requests here target `dev`, release promotion targets `main`.
//   resolveBase  picks the base (see its comment for the order) and says why.
//   syncBase     fetches that one base and, when the branch is behind, STOPS with the exact fix line. It never rebases unless `rebase: true`
//                (`--rebase`), and even then only a clean, unpushed branch: this repo forbids rebasing pushed branches and force-push is blocked.
// It never discards work: a failed rebase is aborted, a dirty tree is never touched, a pushed branch is never rewritten.
import { execFileSync } from 'node:child_process';

export const DEFAULT_BASE = 'dev';
const CANDIDATES = ['dev', 'main'];

function runGit(root, args) {
  try {
    return { ok: true, out: execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).trim() };
  } catch (e) {
    return { ok: false, out: `${e.stderr ?? ''}${e.stdout ?? ''}`.trim() || String(e.message).split('\n')[0] };
  }
}

/** `origin/dev`, `refs/remotes/origin/dev` and `dev` all mean the branch `dev`. */
export function normalizeBase(name, remote = 'origin') {
  return String(name ?? '').trim().replace(/^refs\/(remotes\/|heads\/)?/, '').replace(new RegExp(`^${remote}/`), '');
}

/** The open pull request of the current branch, via gh. Never throws: no gh, no network, no PR all mean null. */
export function ghPullRequest(root, branch) {
  if (!branch) return null;
  try {
    // By branch NAME, not by upstream: a branch cut with `-b x origin/dev` tracks dev, and a bare `gh pr view` then finds the dev to main promotion PR.
    const out = execFileSync('gh', ['pr', 'view', branch, '--json', 'baseRefName,title,number,headRefName,state'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
    const j = JSON.parse(out);
    return j && j.baseRefName && j.headRefName === branch && j.state === 'OPEN' ? { base: String(j.baseRefName), title: String(j.title ?? ''), number: j.number ?? null } : null;
  } catch { return null; }
}

/**
 * Which branch does this one target? First match wins:
 *   1. `--base <branch>` (baseArg)
 *   2. env CHECK_PR_BASE
 *   3. the open pull request's base (gh; skipped silently when gh or a PR is missing)
 *   4. the nearer of origin/dev and origin/main: the one with the fewest commits ahead (`git rev-list --count <ref>..HEAD`), only counting refs that
 *      share a merge-base with HEAD. A tie goes to the one HEAD is less behind, then to dev.
 *   5. default `dev`
 * @returns {{base: string, source: 'arg'|'env'|'pr'|'nearest'|'default', reason: string, pr: object|null}}
 */
export function resolveBase(root, { baseArg = '', env = process.env, remote = 'origin', pullRequest = ghPullRequest } = {}) {
  const arg = normalizeBase(baseArg, remote);
  if (arg) return { base: arg, source: 'arg', reason: 'from --base', pr: null };
  const fromEnv = normalizeBase(env.CHECK_PR_BASE, remote);
  if (fromEnv) return { base: fromEnv, source: 'env', reason: 'from CHECK_PR_BASE', pr: null };

  const branch = runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const pr = branch && branch !== 'HEAD' ? pullRequest(root, branch) : null;
  const prBase = normalizeBase(pr?.base, remote);
  if (prBase) return { base: prBase, source: 'pr', reason: `base of the open pull request${pr.number ? ` #${pr.number}` : ''}`, pr };

  let best = null;
  for (const c of CANDIDATES) {
    const ref = `${remote}/${c}`;
    if (!runGit(root, ['rev-parse', '--verify', '--quiet', ref]).ok) continue;
    if (!runGit(root, ['merge-base', 'HEAD', ref]).ok) continue; // unrelated history: not a candidate
    const ahead = Number(runGit(root, ['rev-list', '--count', `${ref}..HEAD`]).out);
    const behind = Number(runGit(root, ['rev-list', '--count', `HEAD..${ref}`]).out);
    // Fewest commits ahead wins; a tie goes to the one the branch is less behind (a branch cut from main while dev moved on), then to dev (first in the list).
    if (Number.isFinite(ahead) && (!best || ahead < best.ahead || (ahead === best.ahead && behind < best.behind))) best = { base: c, ahead, behind };
  }
  if (best) return { base: best.base, source: 'nearest', reason: `nearest ancestor of HEAD: ${best.ahead} commit(s) ahead, no open pull request found`, pr };
  return { base: DEFAULT_BASE, source: 'default', reason: `no ${remote}/dev or ${remote}/main to compare with, using the default`, pr };
}

/**
 * @returns {{status: 'current'|'rebased'|'skipped'|'fetch-failed'|'behind'|'dirty'|'pushed'|'conflict', behind: number, ok: boolean, message: string}}
 * ok=false means check:pr must stop before running the checks.
 */
export function syncBase(root, { remote = 'origin', base = DEFAULT_BASE, fetch = true, rebase = false } = {}) {
  const branch = runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const ref = `${remote}/${base}`;
  const result = (status, behind, ok, message) => ({ status, behind, ok, message });
  if (!branch || branch === 'HEAD' || branch === base) return result('skipped', 0, true, `on ${branch || 'a detached HEAD'}: nothing to sync`);

  let fetchNote = '';
  if (fetch) {
    const f = runGit(root, ['fetch', remote, base]); // only the base, never other branches
    if (!f.ok) fetchNote = ` (could not fetch ${ref}: ${f.out.split('\n')[0]}; judged against the ${ref} this clone already has, which may be old)`;
  }
  if (!runGit(root, ['rev-parse', '--verify', '--quiet', ref]).ok) return result('fetch-failed', 0, false, `no ${ref} to compare with${fetchNote}. Fix: git -C ${root} fetch ${remote} ${base}`);

  const behind = Number(runGit(root, ['rev-list', '--count', `HEAD..${ref}`]).out) || 0;
  if (behind === 0) return result(fetchNote ? 'fetch-failed' : 'current', 0, true, `up to date with ${ref}${fetchNote}`);

  const mergeFix = `git -C ${root} merge ${ref}`;
  if (!rebase) return result('behind', behind, false, `branch is ${behind} commit(s) behind ${ref}. Fix: ${mergeFix} (this repo forbids rebasing pushed branches; --rebase is only for a clean branch that was never pushed)`);

  const dirty = runGit(root, ['status', '--porcelain', '--untracked-files=no']).out;
  if (dirty) return result('dirty', behind, false, `branch is ${behind} commit(s) behind ${ref} and the working tree has uncommitted changes (not touched). Commit or stash them, then ${mergeFix}`);

  // Rebasing a branch that is already pushed would need a force-push, which this repo blocks: merge the base in instead.
  if (runGit(root, ['rev-parse', '--verify', '--quiet', `${remote}/${branch}`]).ok) {
    return result('pushed', behind, false, `branch is ${behind} commit(s) behind ${ref} and ${branch} is already pushed (a rebase would need a force-push). Fix: ${mergeFix}`);
  }

  const before = runGit(root, ['rev-parse', 'HEAD']).out;
  const r = runGit(root, ['rebase', ref]);
  if (!r.ok) {
    runGit(root, ['rebase', '--abort']);
    const after = runGit(root, ['rev-parse', 'HEAD']).out;
    return result('conflict', behind, false, `branch is ${behind} commit(s) behind ${ref}; the rebase (--rebase) hit a conflict and was aborted (your branch is unchanged${after === before ? '' : ': CHECK git status'}). Fix: ${mergeFix}`);
  }
  return result('rebased', behind, true, `was ${behind} commit(s) behind ${ref}: rebased onto it because --rebase was given (old tip ${before.slice(0, 8)})`);
}
