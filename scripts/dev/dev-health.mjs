#!/usr/bin/env node
// IDX-1207: the state of the dev branch, from the post-merge CI runs (ci.yml on push to dev runs every suite on the new head).
//   node scripts/dev/dev-health.mjs            print: current head, its run, last green head, failing jobs and tests, suspect PRs
//   node scripts/dev/dev-health.mjs --json     the same as JSON
//   node scripts/dev/dev-health.mjs --report   CI only (job `dev-health`): commit status dev/health on this sha, the run summary, and the
//                                              pinned "dev health" issue (body = current state; a comment when dev turns red, edited while
//                                              it stays red, one when it is green again; label dev-red while red)
// Needs `gh` (logged in locally; GH_TOKEN in CI). Repo: GITHUB_REPOSITORY or emberyard/idx.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GREEN_MARK, ISSUE_LABEL, ISSUE_TITLE, RED_LABEL, RED_MARK, STATUS_CONTEXT, failingTests, issueAction, renderReport, statusDescription, summarizeJobs, suspectPrs } from './dev-health-lib.mjs';

const REPO = process.env.GITHUB_REPOSITORY || 'emberyard/idx';

function gh(args, { input, allowFail = false } = {}) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input, maxBuffer: 256 << 20 });
  if (r.status !== 0 && !allowFail) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return r.status === 0 ? r.stdout : '';
}
const api = (path, opts) => JSON.parse(gh(['api', path], opts) || 'null');
const send = (method, path, body, allowFail = false) => gh(['api', '-X', method, path, '--input', '-'], { input: JSON.stringify(body), allowFail });

/** Post-merge runs of CI on dev, newest first. */
const devRuns = () => (api(`repos/${REPO}/actions/workflows/ci.yml/runs?branch=dev&event=push&per_page=50`)?.workflow_runs ?? []);

function jobsOf(runId, attempt) {
  const path = attempt ? `repos/${REPO}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100` : `repos/${REPO}/actions/runs/${runId}/jobs?per_page=100`;
  return api(path)?.jobs ?? [];
}

function testsOf(jobs) {
  const out = [];
  for (const j of jobs) {
    if (j.status !== 'completed' || ['success', 'skipped'].includes(j.conclusion)) continue;
    const log = gh(['api', `repos/${REPO}/actions/jobs/${j.id}/logs`], { allowFail: true });
    for (const t of failingTests(log)) if (!out.includes(t)) out.push(t);
  }
  return out.slice(0, 40);
}

function suspectsBetween(green, head) {
  if (!green || !head || green === head) return [];
  const cmp = api(`repos/${REPO}/compare/${green}...${head}`, { allowFail: true });
  return suspectPrs((cmp?.commits ?? []).map((c) => c.commit?.message).reverse());
}

function status() {
  const head = api(`repos/${REPO}/branches/dev`).commit.sha;
  const runs = devRuns();
  const headRun = runs.find((r) => r.head_sha === head);
  const done = runs.find((r) => r.status === 'completed' && ['success', 'failure', 'timed_out'].includes(r.conclusion));
  const green = runs.find((r) => r.status === 'completed' && r.conclusion === 'success');
  const out = {
    head,
    headRun: headRun ? { id: headRun.id, status: headRun.status, conclusion: headRun.conclusion, url: headRun.html_url } : null,
    lastResult: done ? { sha: done.head_sha, conclusion: done.conclusion, url: done.html_url, at: done.updated_at } : null,
    lastGreen: green?.head_sha ?? '',
    failedJobs: [],
    failingTests: [],
    suspects: [],
  };
  if (done && done.conclusion !== 'success') {
    const jobs = jobsOf(done.id);
    out.failedJobs = summarizeJobs(jobs).failed;
    out.failingTests = testsOf(jobs);
    out.suspects = suspectsBetween(out.lastGreen, done.head_sha);
  }
  out.state = !done ? 'unknown' : done.conclusion === 'success' ? 'green' : 'red';
  return out;
}

function print(s) {
  const sh = (x) => String(x ?? '').slice(0, 9) || '-';
  console.log(`dev health: ${s.state.toUpperCase()}`);
  console.log(`  dev head        ${sh(s.head)}  post-merge run: ${s.headRun ? `${s.headRun.status}${s.headRun.conclusion ? `/${s.headRun.conclusion}` : ''} ${s.headRun.url}` : 'none yet (queued, or replaced by a newer head)'}`);
  console.log(`  last result     ${s.lastResult ? `${sh(s.lastResult.sha)} ${s.lastResult.conclusion} ${s.lastResult.url}` : 'none'}`);
  console.log(`  last green      ${sh(s.lastGreen)}`);
  if (s.state === 'red') {
    console.log(`  failed jobs     ${s.failedJobs.join(', ') || '-'}`);
    console.log(`  suspect PRs     ${s.suspects.map((n) => `#${n}`).join(' ') || (s.lastGreen ? '-' : '(no green head on record)')}`);
    for (const t of s.failingTests) console.log(`  FAIL ${t}`);
  }
}

function report() {
  const sha = process.env.GITHUB_SHA;
  const runId = process.env.GITHUB_RUN_ID;
  if (!sha || !runId) throw new Error('--report runs in CI (GITHUB_SHA and GITHUB_RUN_ID are not set)');
  const runUrl = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${REPO}/actions/runs/${runId}`;
  const jobs = jobsOf(runId, process.env.GITHUB_RUN_ATTEMPT);
  const sum = summarizeJobs(jobs);
  const state = sum.state === 'green' ? 'green' : 'red'; // the report job runs last: anything not green (incl. a job that did not finish) is red
  const lastGreen = devRuns().find((r) => String(r.id) !== String(runId) && r.status === 'completed' && r.conclusion === 'success')?.head_sha ?? '';
  const tests = state === 'red' ? testsOf(jobs) : [];
  const suspects = state === 'red' ? suspectsBetween(lastGreen, sha) : [];
  const failed = state === 'red' ? (sum.failed.length ? sum.failed : sum.pending) : [];
  const at = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const text = renderReport({ repo: REPO, sha, state, failed, tests, lastGreen, suspects, runUrl, at });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);

  send('POST', `repos/${REPO}/statuses/${sha}`, { state: state === 'green' ? 'success' : 'failure', context: STATUS_CONTEXT, description: statusDescription({ state, failed, suspects }), target_url: runUrl });

  for (const [name, color, description] of [[ISSUE_LABEL, '0e8a16', 'The dev health tracking issue'], [RED_LABEL, 'b60205', 'dev post-merge run is red']]) send('POST', `repos/${REPO}/labels`, { name, color, description }, true);
  let issue = (api(`repos/${REPO}/issues?labels=${ISSUE_LABEL}&state=all&per_page=20`) ?? []).filter((i) => !i.pull_request && i.title === ISSUE_TITLE).sort((a, b) => a.number - b.number)[0];
  if (!issue) {
    issue = JSON.parse(send('POST', `repos/${REPO}/issues`, { title: ISSUE_TITLE, body: text, labels: [ISSUE_LABEL] }));
    send('POST', 'graphql', { query: 'mutation($id:ID!){pinIssue(input:{issueId:$id}){issue{number}}}', variables: { id: issue.node_id } }, true);
  }
  const n = issue.number;
  const wasRed = (issue.labels ?? []).some((l) => (l.name ?? l) === RED_LABEL);
  send('PATCH', `repos/${REPO}/issues/${n}`, { body: text, state: 'open' });
  const action = issueAction(wasRed, state);
  if (action === 'new-red-comment') send('POST', `repos/${REPO}/issues/${n}/comments`, { body: `${RED_MARK}\n${text}` });
  if (action === 'edit-red-comment') {
    const comments = api(`repos/${REPO}/issues/${n}/comments?per_page=100`) ?? [];
    const last = [...comments].reverse().find((c) => String(c.body ?? '').startsWith(RED_MARK));
    if (last) send('PATCH', `repos/${REPO}/issues/comments/${last.id}`, { body: `${RED_MARK}\n${text}` });
    else send('POST', `repos/${REPO}/issues/${n}/comments`, { body: `${RED_MARK}\n${text}` });
  }
  if (action === 'new-green-comment') send('POST', `repos/${REPO}/issues/${n}/comments`, { body: `${GREEN_MARK}\n${text}` });
  if (state === 'red') send('POST', `repos/${REPO}/issues/${n}/labels`, { labels: [RED_LABEL] });
  else gh(['api', '-X', 'DELETE', `repos/${REPO}/issues/${n}/labels/${RED_LABEL}`], { allowFail: true });
  console.log(`dev health ${state} at ${sha.slice(0, 9)}: status ${STATUS_CONTEXT}, issue #${n} (${action})`);
}

function main(argv) {
  if (argv.includes('--report')) { report(); return 0; }
  const s = status();
  if (argv.includes('--json')) console.log(JSON.stringify(s, null, 2));
  else print(s);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(`dev-health: ${e instanceof Error ? e.message : e}`); process.exit(1); }
}
