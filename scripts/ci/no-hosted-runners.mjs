#!/usr/bin/env node
// ticket 1386: GitHub-hosted runners are banned for this repo (one night of hosted runs billed overage on 21 Nov). Every job runs on the
// owner's Mac Studio runner. IDX-1423: those workflows now live in .github/workflows-mac/ (GitHub never reads that folder). This fails when any workflow there could run a job anywhere else, cost storage, or download
// a toolchain on every run:
//   - a job whose `runs-on` is not exactly [self-hosted, macOS, ARM64] (no expression, no group, no hosted label)
//   - a job that calls a reusable workflow (`jobs.<id>.uses`): the called workflow picks its own runner
//   - a matrix that carries a runner (runs-on/os/runner/label keys), or a `container:` / `services:` (Linux-only, pulls images)
//   - a job without `timeout-minutes`, or a workflow without a top-level `permissions:`
//   - `pull_request_target`, actions/upload-artifact, actions/download-artifact, actions/cache, `cache:` on a setup action,
//     and the toolchain-downloading setup actions (actions/setup-*, pnpm/action-setup): scripts/ci/mac-toolchain.sh uses what is on the Mac
// Plain node, no YAML library: the workflows here use block style with two-space indent, and the check is strict about it.
//   node scripts/ci/no-hosted-runners.mjs [dir]       exit 0 clean, 1 with one line per problem
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RUNS_ON = '[self-hosted, macOS, ARM64]';
const BANNED_USES = [
  [/^actions\/upload-artifact@/, 'artifact storage is billed'],
  [/^actions\/download-artifact@/, 'artifacts are banned (storage is billed)'],
  [/^actions\/cache(\/[a-z]+)?@/, 'cache storage is billed; keep caches on the runner disk'],
  [/^actions\/setup-[a-z]+@/, 'downloads a toolchain; use scripts/ci/mac-toolchain.sh'],
  [/^pnpm\/action-setup@/, 'downloads pnpm; use scripts/ci/mac-toolchain.sh (corepack, network off)'],
  [/^docker:\/\//, 'container actions pull images and need Linux'],
];
const MATRIX_RUNNER_KEYS = /^(runs-on|runs_on|os|runner|runners|label|labels|platform)$/i;

const indentOf = (l) => l.length - l.trimStart().length;
const strip = (l) => { const i = l.search(/\s#/); return (i >= 0 ? l.slice(0, i) : l).trimEnd(); };
const unquote = (v) => v.trim().replace(/^(['"])(.*)\1$/, '$2');

/** Pure: problems in one workflow's text. Each problem is "<file>: <job or -> <message>". */
export function checkWorkflow(text, file = 'workflow.yml') {
  const lines = text.split('\n').map((l) => l.replace(/\t/g, '        ')).filter((l) => !/^\s*#/.test(l));
  const out = [];
  const bad = (job, msg) => out.push(`${file}: ${job}: ${msg}`);
  const top = (key) => lines.findIndex((l) => new RegExp(`^${key}:`).test(l));

  if (/\bpull_request_target\b/.test(lines.join('\n'))) bad('-', 'pull_request_target runs fork code with secrets; not allowed');
  if (top('permissions') < 0) bad('-', 'no top-level permissions: (default to contents: read)');
  // Steps anywhere in the file.
  for (const l of lines) {
    const m = strip(l).match(/^\s*(?:-\s+)?uses:\s*(.+)$/);
    if (m) { const u = unquote(m[1]); for (const [re, why] of BANNED_USES) if (re.test(u)) bad('-', `uses ${u}: ${why}`); }
    if (/^\s+cache:\s*\S/.test(strip(l)) && !/^\s+cache:\s*(false|''|"")\s*$/.test(strip(l))) bad('-', `"${l.trim()}": the actions cache is billed storage`);
  }

  const j = top('jobs');
  if (j < 0) { bad('-', 'no jobs:'); return out; }
  const end = lines.findIndex((l, i) => i > j && l.trim() && indentOf(l) === 0);
  const body = lines.slice(j + 1, end < 0 ? undefined : end);
  const starts = [];
  body.forEach((l, i) => { const m = l.match(/^  ([A-Za-z0-9_-]+):\s*$/); if (m) starts.push([m[1], i]); });
  if (!starts.length) bad('-', 'jobs: has no job ids at two-space indent');
  starts.forEach(([id, at], k) => {
    const block = body.slice(at + 1, k + 1 < starts.length ? starts[k + 1][1] : undefined);
    const keys = new Map();
    block.forEach((l, i) => { const m = strip(l).match(/^    ([A-Za-z0-9_-]+):\s*(.*)$/); if (m) keys.set(m[1], { value: m[2], i }); });
    if (keys.has('uses')) bad(id, `calls a reusable workflow (${unquote(keys.get('uses').value)}); it picks its own runner`);
    const ro = keys.get('runs-on');
    if (!ro) { if (!keys.has('uses')) bad(id, `no runs-on (must be ${RUNS_ON})`); }
    else if (ro.value.trim() !== RUNS_ON) bad(id, `runs-on ${ro.value.trim() || '(block form)'} is not exactly ${RUNS_ON}`);
    if (!keys.has('timeout-minutes')) bad(id, 'no timeout-minutes');
    else if (!/^\d+$/.test(keys.get('timeout-minutes').value.trim())) bad(id, 'timeout-minutes must be a plain number');
    for (const k of ['container', 'services']) if (keys.has(k)) bad(id, `${k}: needs Docker on Linux; not on this runner`);
    const st = keys.get('strategy');
    if (st) {
      const sub = block.slice(st.i + 1);
      const stop = sub.findIndex((l) => l.trim() && indentOf(l) <= 4);
      for (const l of sub.slice(0, stop < 0 ? undefined : stop)) {
        const m = strip(l).match(/^\s*(?:-\s+)?([A-Za-z0-9_-]+):/);
        if (m && MATRIX_RUNNER_KEYS.test(m[1])) bad(id, `matrix key "${m[1]}" could carry a runner label`);
      }
    }
  });
  return out;
}

/** The workflow files of a directory (.yml and .yaml). */
export function workflowFiles(dir) {
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => join(dir, f));
}

export function checkDir(dir) {
  return workflowFiles(dir).flatMap((p) => checkWorkflow(readFileSync(p, 'utf8'), p.slice(p.lastIndexOf('.github/') >= 0 ? p.lastIndexOf('.github/') : 0)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dir = process.argv[2] ?? join(root, '.github/workflows-mac');
  const files = workflowFiles(dir);
  const problems = checkDir(dir);
  for (const p of problems) console.error(p);
  if (problems.length) { console.error(`no-hosted-runners: ${problems.length} problem(s). Every job runs on ${RUNS_ON} (the owner's Mac Studio); see docs/RELEASING-LOCALLY.md.`); process.exit(1); }
  console.log(`no-hosted-runners: ${files.length} workflow(s), every job on ${RUNS_ON}`);
}
