// IDX-1207: pure helpers for dev health (scripts/dev/dev-health.mjs). The fast lane merges into dev on related tests only; the full
// suites run after the merge on the new dev head (ci.yml, push to dev). These helpers turn that run into: green or red, which jobs and
// tests failed, and which merged pull requests are suspect (the ones between the last green dev head and this one).

export const ISSUE_TITLE = 'dev health';
export const ISSUE_LABEL = 'dev-health';
export const RED_LABEL = 'dev-red';
export const STATUS_CONTEXT = 'dev/health';
export const RED_MARK = '<!-- dev-health:red -->';
export const GREEN_MARK = '<!-- dev-health:green -->';
/** The job that reports; never part of its own verdict. */
export const REPORT_JOB = 'dev-health';

/** Pure: jobs = [{ name, status, conclusion }] of one run. Skipped jobs (PR-only ones) do not count. */
export function summarizeJobs(jobs) {
  const counted = (jobs ?? []).filter((j) => j.name !== REPORT_JOB && j.conclusion !== 'skipped');
  const pending = counted.filter((j) => j.status !== 'completed').map((j) => j.name);
  const failed = counted.filter((j) => j.status === 'completed' && j.conclusion !== 'success').map((j) => j.name);
  const state = failed.length ? 'red' : pending.length ? 'running' : counted.length ? 'green' : 'unknown';
  return { state, failed, pending, passed: counted.filter((j) => j.conclusion === 'success').map((j) => j.name) };
}

const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/;
const ANSI = /\u001b\[[0-9;]*m/g;

/** Pure: failing test lines from a vitest or jest log ("FAIL  src/a.test.ts > group > name"). Unique, in order, at most `max`. */
export function failingTests(logText, max = 30) {
  const out = [];
  for (const raw of String(logText ?? '').split('\n')) {
    const line = raw.replace(STAMP, '').replace(ANSI, '').trim();
    const m = /^(?:FAIL|×|✗)\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?(?:\s+>\s+.+)?)$/.exec(line);
    if (!m) continue;
    const t = m[1].replace(/\s+\d+ms$/, '').replace(/\s+\[[^\]]*\]$/, '');
    if (!out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** Pure: PR numbers from squash-merge commit messages "Title (#123)", newest first, unique. */
export function suspectPrs(messages) {
  const out = [];
  for (const m of messages ?? []) {
    const first = String(m ?? '').split('\n')[0];
    const hit = /\(#(\d+)\)\s*$/.exec(first);
    if (hit && !out.includes(Number(hit[1]))) out.push(Number(hit[1]));
  }
  return out;
}

/** Pure: what to do on the tracking issue. wasRed = it has the dev-red label now. */
export function issueAction(wasRed, state) {
  if (state === 'red') return wasRed ? 'edit-red-comment' : 'new-red-comment';
  if (state === 'green') return wasRed ? 'new-green-comment' : 'none';
  return 'none';
}

const short = (sha) => String(sha ?? '').slice(0, 9);

/** Pure: the plain report (step summary, issue body, comment). */
export function renderReport({ repo, sha, state, failed = [], tests = [], lastGreen = '', suspects = [], runUrl = '', at = '' }) {
  const lines = [];
  lines.push(`## dev is ${state === 'green' ? 'GREEN' : state === 'red' ? 'RED' : state.toUpperCase()} at ${short(sha)}`);
  lines.push('');
  lines.push(`- Head: [${short(sha)}](https://github.com/${repo}/commit/${sha})${at ? ` (${at})` : ''}`);
  if (runUrl) lines.push(`- Post-merge run: ${runUrl}`);
  lines.push(`- Last green dev head: ${lastGreen ? `[${short(lastGreen)}](https://github.com/${repo}/commit/${lastGreen})` : 'none on record'}`);
  if (state === 'red') {
    lines.push(`- Failed jobs: ${failed.length ? failed.join(', ') : '(none named)'}`);
    lines.push(`- Suspect PRs (merged after the last green head): ${suspects.length ? suspects.map((n) => `#${n}`).join(' ') : lastGreen ? '(none found in the commit range)' : '(no green head on record: start with the newest)'}`);
    if (tests.length) {
      lines.push('', 'Failing tests:', '');
      for (const t of tests) lines.push(`- \`${t}\``);
    }
    lines.push('', 'Fix forward: one PR that fixes the failing test or reverts the suspect. Check from a terminal: `node scripts/dev/dev-health.mjs`.');
  }
  return lines.join('\n') + '\n';
}

/** Pure: commit status description (GitHub caps it at 140 characters). */
export function statusDescription({ state, failed = [], suspects = [] }) {
  if (state === 'green') return 'all post-merge jobs passed';
  const d = `failed: ${failed.join(', ') || '?'}${suspects.length ? `; suspect ${suspects.map((n) => `#${n}`).join(' ')}` : ''}`;
  return d.length > 140 ? `${d.slice(0, 137)}...` : d;
}
