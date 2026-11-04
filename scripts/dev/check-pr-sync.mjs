// IDX-867: `pnpm check:pr` must judge the branch as CI will, on top of the newest main (CI tests the merge of the PR into main).
// syncBase fetches origin/main and, if the branch is behind, rebases it (clean tree, branch not pushed yet) or stops with the exact fix line.
// It never discards work: a failed rebase is aborted, a dirty tree is never touched, a pushed branch is never rewritten (force-push is blocked in this repo).
import { execFileSync } from 'node:child_process';

function runGit(root, args) {
  try {
    return { ok: true, out: execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).trim() };
  } catch (e) {
    return { ok: false, out: `${e.stderr ?? ''}${e.stdout ?? ''}`.trim() || String(e.message).split('\n')[0] };
  }
}

/**
 * @returns {{status: 'current'|'rebased'|'skipped'|'fetch-failed'|'dirty'|'pushed'|'conflict', behind: number, ok: boolean, message: string}}
 * ok=false means check:pr must stop before running the checks.
 */
export function syncBase(root, { remote = 'origin', base = 'main', fetch = true } = {}) {
  const branch = runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const ref = `${remote}/${base}`;
  const result = (status, behind, ok, message) => ({ status, behind, ok, message });
  if (!branch || branch === 'HEAD' || branch === base) return result('skipped', 0, true, `on ${branch || 'a detached HEAD'}: nothing to sync`);

  let fetchNote = '';
  if (fetch) {
    const f = runGit(root, ['fetch', remote, base]);
    if (!f.ok) fetchNote = ` (could not fetch ${ref}: ${f.out.split('\n')[0]}; judged against the ${ref} this clone already has, which may be old)`;
  }
  if (!runGit(root, ['rev-parse', '--verify', '--quiet', ref]).ok) return result('fetch-failed', 0, false, `no ${ref} to compare with${fetchNote}. Fix: git fetch ${remote} ${base}`);

  const behind = Number(runGit(root, ['rev-list', '--count', `HEAD..${ref}`]).out) || 0;
  if (behind === 0) return result(fetchNote ? 'fetch-failed' : 'current', 0, true, `up to date with ${ref}${fetchNote}`);

  const fix = `rebase onto ${ref}: git rebase ${ref}`;
  const dirty = runGit(root, ['status', '--porcelain', '--untracked-files=no']).out;
  if (dirty) return result('dirty', behind, false, `branch is ${behind} commit(s) behind ${ref} and the working tree has uncommitted changes (not touched). Commit or stash them, then ${fix}`);

  // Rebasing a branch that is already pushed would need a force-push, which this repo blocks: merge main in instead.
  if (runGit(root, ['rev-parse', '--verify', '--quiet', `${remote}/${branch}`]).ok) {
    return result('pushed', behind, false, `branch is ${behind} commit(s) behind ${ref} and ${branch} is already pushed (a rebase would need a force-push). Fix: git merge ${ref}`);
  }

  const before = runGit(root, ['rev-parse', 'HEAD']).out;
  const r = runGit(root, ['rebase', ref]);
  if (!r.ok) {
    runGit(root, ['rebase', '--abort']);
    const after = runGit(root, ['rev-parse', 'HEAD']).out;
    return result('conflict', behind, false, `branch is ${behind} commit(s) behind ${ref}; the automatic rebase hit a conflict and was aborted (your branch is unchanged${after === before ? '' : ': CHECK git status'}). Fix: git rebase ${ref}, resolve the conflicts, git rebase --continue`);
  }
  return result('rebased', behind, true, `was ${behind} commit(s) behind ${ref}: rebased onto it automatically (old tip ${before.slice(0, 8)})`);
}
