/**
 * IDX-1342 (security review 22 Nov, finding 9): before the Nightly builds and signs a new dev tip, every commit on dev's own line since the last build must be
 * one GitHub itself made and signed (a squash merge: committer GitHub, signature verified) for a trusted account. A commit pushed straight
 * to dev, or merged by anyone else, is not built: the Nightly stays on the build it has and the log says why. A legitimate dev tip passes
 * with nothing to do. When GitHub cannot be asked (no gh, not signed in, offline) the build goes ahead and the log says so, so a missing
 * tool never stops the Nightly; only a positive mismatch does.
 *
 * Read from the copy of this file that is already on disk (the trusted build), before dev is checked out, so a new commit cannot change it.
 */
import { execFileSync } from 'node:child_process';

/** The accounts whose GitHub-made commits on dev get built. IDX_NIGHTLY_TRUSTED_AUTHORS (comma list) adds more on this Mac. */
export const TRUSTED_AUTHORS = ['rahul-only4values'];
/** The committer GitHub writes on a squash merge it makes and signs. */
export const GITHUB_COMMITTER = 'noreply@github.com';

/** `git@github.com:o/r.git` or `https://github.com/o/r(.git)` -> `o/r`; null for anything else. */
export function repoOf(remoteUrl) {
  const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(String(remoteUrl).trim());
  return m ? m[1] : null;
}

/** Pure: one `gh api --jq` tsv line per commit -> rows. */
export function parseRows(text) {
  return String(text).split('\n').filter(Boolean).map((line) => {
    const [sha, verified, committer, login] = line.split('\t');
    return { sha, verified: verified === 'true', committer: committer ?? '', login: login ?? '' };
  });
}

/** Pure: the verdict for the commits git says are new (`shas`) against what GitHub says about them (`rows`). */
export function judge(shas, rows, authors = TRUSTED_AUTHORS) {
  if (shas.length === 0) return { ok: true, why: 'no new commits' };
  const by = new Map(rows.map((r) => [r.sha, r]));
  for (const sha of shas) {
    const r = by.get(sha);
    const s = sha.slice(0, 9);
    if (!r) return { ok: false, why: `GitHub does not list ${s} in the range` };
    if (!r.verified) return { ok: false, why: `${s} has no signature GitHub verified` };
    if (r.committer !== GITHUB_COMMITTER) return { ok: false, why: `${s} was not merged by GitHub (committer ${r.committer || 'unknown'})` };
    if (!authors.includes(r.login)) return { ok: false, why: `${s} is by ${r.login || 'an unknown account'}, not a trusted account` };
  }
  return { ok: true, why: `${shas.length} commit(s) merged and signed by GitHub for a trusted account` };
}

/**
 * The check. `base` = the sha the Nightly was last built from (or null), `head` = the dev tip about to be built.
 * Deps are injectable for the test: `git(...args)` -> stdout, `gh(...args)` -> stdout (throws when gh is missing or fails).
 * Returns { ok, why, unavailable? }.
 */
export function verifyDevRange({ base, head, git, gh, env = process.env }) {
  if (env.IDX_NIGHTLY_SKIP_VERIFY === '1') return { ok: true, why: 'skipped (IDX_NIGHTLY_SKIP_VERIFY=1)', unavailable: true };
  const authors = [...TRUSTED_AUTHORS, ...String(env.IDX_NIGHTLY_TRUSTED_AUTHORS ?? '').split(',').map((s) => s.trim()).filter(Boolean)];
  let from = null;
  if (base) { try { git('merge-base', '--is-ancestor', base, head); from = base; } catch { from = null; } }
  // dev's own line (first parent): each is a merge GitHub made for a trusted account, which vouches for what it brought in (a merge-commit
  // PR may carry that account's own unsigned commits, e.g. a promotion branch). No earlier build (or history moved): the tip alone.
  const shas = from ? git('rev-list', '--first-parent', `${from}..${head}`).split('\n').filter(Boolean) : [head];
  if (shas.length === 0) return { ok: true, why: 'no new commits' };
  const repo = repoOf(git('remote', 'get-url', 'origin'));
  if (!repo) return { ok: true, why: 'origin is not a GitHub repository; not checked', unavailable: true };
  const jq = '.commits[] | [.sha, (.commit.verification.verified | tostring), .commit.committer.email, (.author.login // "")] | @tsv';
  const one = '[.sha, (.commit.verification.verified | tostring), .commit.committer.email, (.author.login // "")] | @tsv';
  let out;
  try {
    out = from
      ? gh('api', '--paginate', `repos/${repo}/compare/${from}...${head}?per_page=100`, '--jq', jq)
      : gh('api', `repos/${repo}/commits/${head}`, '--jq', one);
  } catch (err) {
    return { ok: true, why: `could not ask GitHub (${String(err?.message ?? err).split('\n')[0].slice(0, 160)}); built unchecked`, unavailable: true };
  }
  const rows = parseRows(out);
  // GitHub's compare lists at most 250 commits: ask about any missing one directly (a long hold can leave many to build).
  const seen = new Set(rows.map((r) => r.sha));
  try {
    for (const sha of shas.filter((x) => !seen.has(x)).slice(0, MAX_SINGLE)) rows.push(...parseRows(gh('api', `repos/${repo}/commits/${sha}`, '--jq', one)));
  } catch (err) {
    return { ok: true, why: `could not ask GitHub (${String(err?.message ?? err).split('\n')[0].slice(0, 160)}); built unchecked`, unavailable: true };
  }
  return judge(shas, rows, authors);
}

/** Single-commit lookups after a short compare answer. */
const MAX_SINGLE = 400;

/** Real deps for update.mjs. */
export function realDeps(repoDir) {
  return {
    git: (...a) => execFileSync('git', ['-C', repoDir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
    gh: (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }),
  };
}
