#!/usr/bin/env node
// IDX-1166 lane C: a FAKE `gh` for tests and live checks. It never touches the network, never reads a real sign-in and never writes outside its scratch folder.
// It answers `repo view`, `pr view`, `pr create`, `pr checks`, `run view <id> --log-failed` and `run rerun <id> --failed` from `<scratch>/gh-state.json` and
// records EVERY call (also the ones it refuses, such as `auth login`) as one JSON line in `<scratch>/gh-calls.jsonl`: { argv, cwd, stdin }.
// The scratch folder is `FAKE_GH_DIR`. State keys (all optional):
//   auth: false            every command fails with gh's own "run gh auth login" text (signed out)
//   offline: true          every command fails like a network error
//   noGithub: true         `repo view` says the remote is not a GitHub host
//   visibility: "public"   (default "private")     repo: { nameWithOwner, defaultBranch, url }
//   pr: null | { number, state, title, base, head, body, draft, url, headRefOid }     checks: [ { name, workflow, state, bucket, link, startedAt, completedAt } ]
//   logs: { "<run id>": "log text" }     createFails: "text"     nextPr: 894     reruns: [ids]
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const dir = process.env.FAKE_GH_DIR;
if (!dir) { process.stderr.write('fake gh: FAKE_GH_DIR is not set\n'); process.exit(3); }
const statePath = join(dir, 'gh-state.json');
const argv = process.argv.slice(2);
const readState = () => { try { return JSON.parse(readFileSync(statePath, 'utf8')); } catch { return {}; } };
const writeState = (s) => writeFileSync(statePath, `${JSON.stringify(s, null, 2)}\n`);
const stdin = (() => { if (!argv.includes('-') && !argv.includes('--body-file')) return ''; try { return readFileSync(0, 'utf8'); } catch { return ''; } })();
appendFileSync(join(dir, 'gh-calls.jsonl'), `${JSON.stringify({ argv, cwd: process.cwd(), stdin })}\n`);

const out = (v) => process.stdout.write(typeof v === 'string' ? v : `${JSON.stringify(v)}\n`);
const fail = (code, text) => { process.stderr.write(`${text}\n`); process.exit(code); };
const state = readState();
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const pick = (obj, fields) => Object.fromEntries(String(fields ?? '').split(',').filter(Boolean).map((f) => [f, obj[f] ?? null]));

if (state.auth === false) fail(4, 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.');
if (state.offline === true) fail(1, 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com');

const repo = { nameWithOwner: 'emberyard/ship-fixture', defaultBranch: 'main', url: 'https://github.com/emberyard/ship-fixture', ...(state.repo ?? {}) };
const rollup = (checks) => (checks ?? []).map((c) => ({
  name: c.name, status: c.bucket === 'pending' ? 'IN_PROGRESS' : 'COMPLETED',
  conclusion: c.bucket === 'pass' ? 'SUCCESS' : c.bucket === 'fail' ? 'FAILURE' : c.bucket === 'cancel' ? 'CANCELLED' : c.bucket === 'skipping' ? 'SKIPPED' : '',
}));

const [a, b] = argv;
if (a === 'repo' && b === 'view') {
  if (state.noGithub === true) fail(1, 'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`');
  out(pick({ nameWithOwner: repo.nameWithOwner, visibility: String(state.visibility ?? 'private').toUpperCase(), defaultBranchRef: { name: repo.defaultBranch }, url: repo.url }, flag('--json')));
} else if (a === 'pr' && b === 'view') {
  const pr = state.pr;
  if (!pr) fail(1, 'no pull requests found for branch "feat/x"');
  const n = argv[2] && !argv[2].startsWith('-') ? Number(argv[2]) : pr.number;
  if (n !== pr.number) fail(1, `GraphQL: Could not resolve to a PullRequest with the number of ${n}. (repository.pullRequest)`);
  out(pick({
    number: pr.number, state: pr.state ?? 'OPEN', title: pr.title, url: pr.url, isDraft: pr.draft === true, headRefName: pr.head, baseRefName: pr.base, headRefOid: pr.headRefOid,
    mergedAt: pr.state === 'MERGED' ? '2026-11-11T10:00:00Z' : null, closedAt: pr.state === 'CLOSED' ? '2026-11-11T10:00:00Z' : null, statusCheckRollup: rollup(state.checks),
  }, flag('--json')));
} else if (a === 'pr' && b === 'create') {
  if (argv.includes('--dry-run') || argv.includes('--web') || argv.some((x) => x.startsWith('--fill'))) fail(2, 'fake gh: refused (dry-run, web and fill are never used)');
  if (state.createFails) fail(1, String(state.createFails));
  if (state.pr && state.pr.state === 'OPEN') fail(1, `a pull request for branch "${flag('--head')}" into branch "${flag('--base')}" already exists:\n${state.pr.url}`);
  const number = state.nextPr ?? 894;
  let sha = '1111111111111111111111111111111111111111';
  try { sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: process.cwd(), encoding: 'utf8' }).trim(); } catch { /* not in a repository */ }
  const url = `${repo.url}/pull/${number}`;
  state.pr = { number, state: 'OPEN', title: flag('--title'), base: flag('--base'), head: flag('--head'), body: stdin, draft: argv.includes('--draft'), url, headRefOid: sha };
  state.nextPr = number + 1;
  writeState(state);
  out(`${url}\n`);
} else if (a === 'pr' && b === 'checks') {
  const checks = state.checks ?? [];
  if (!state.pr) fail(1, 'no pull requests found for branch "feat/x"');
  if (checks.length === 0) fail(1, `no checks reported on the '${state.pr.head}' branch`);
  out(checks.map((c) => pick(c, flag('--json'))));
  process.exitCode = checks.some((c) => c.bucket === 'pending') ? 8 : checks.some((c) => c.bucket === 'fail' || c.bucket === 'cancel') ? 1 : 0;
} else if (a === 'run' && b === 'view') {
  if (flag('--log-failed') !== undefined || !argv.includes('--log-failed')) { /* the flag has no value: fine */ }
  const log = (state.logs ?? {})[argv[2]];
  if (log === undefined) fail(1, `could not find any workflow run with ID ${argv[2]}`);
  out(`${log}\n`);
} else if (a === 'run' && b === 'rerun') {
  state.reruns = [...(state.reruns ?? []), argv[2]];
  writeState(state);
  out(`✓ Requested rerun of run ${argv[2]} with only failed jobs\n`);
} else {
  fail(2, `fake gh: "${argv.join(' ')}" is not supported (it is also not a command IDX may run)`);
}
