#!/usr/bin/env node
// IDX-1423: the repo is public, so .github/workflows/ may hold ONLY fork-safe workflows on GitHub-hosted Ubuntu. Anything that targets the
// owner's Mac, signs, notarizes, publishes or reads a secret lives in .github/workflows-mac/ (GitHub never reads that folder).
// Rules for every .yml/.yaml in .github/workflows/:
//   - triggers are only pull_request and push (never pull_request_target, workflow_run, workflow_dispatch, schedule, ...)
//   - top-level `permissions:` is exactly `contents: read`; no `write` anywhere
//   - no `secrets.` reference and no `self-hosted`; every `runs-on` is ubuntu-latest or a pinned ubuntu-XX.XX
//   - every job has `timeout-minutes`; the workflow has a `concurrency:` block
//   - every `uses:` is an allow-listed action pinned to a full 40-hex commit SHA with a `# vX.Y.Z` comment
//   - actions/checkout sets `persist-credentials: false`
//   - no `${{ ... }}` expression inside a `run:` script (put the value in `env:` first: script injection)
// Plain node, no YAML library: block style with two-space indent, like no-hosted-runners.mjs.
//   node scripts/ci/hosted-workflows.mjs [dir]       exit 0 clean, 1 with one line per problem
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The only third-party actions .github/workflows/ may use. This is the owner's allow-list (docs/WORKFLOW.md "Hosted checks"). */
export const ALLOWED_ACTIONS = ['actions/checkout', 'actions/setup-node'];
const indentOf = (l) => l.length - l.trimStart().length;

/** Pure: problems in one workflow's text, each "<file>: <message>". */
export function checkHosted(text, file = 'workflow.yml') {
  const all = text.split('\n').map((l) => l.replace(/\t/g, '        '));
  const out = [];
  const bad = (m) => out.push(`${file}: ${m}`);
  const code = all.filter((l) => !/^\s*#/.test(l));
  const joined = code.join('\n');

  if (/\bpull_request_target\b/.test(joined)) bad('pull_request_target is not allowed');
  if (/\bself-hosted\b/i.test(joined)) bad('self-hosted runners are not allowed here (the Mac workflows live in .github/workflows-mac/)');
  if (/\bsecrets\s*[.\[]/.test(joined)) bad('no secrets in a public repository workflow');
  if (/write-all|:\s*write\b/.test(joined)) bad('no write permission at any level');
  if (!/^permissions:\n  contents: read\n/m.test(joined)) bad('top-level permissions must be exactly "contents: read"');
  if (!/^concurrency:/m.test(joined)) bad('no concurrency: block');
  if (!/cancel-in-progress:/.test(joined)) bad('concurrency has no cancel-in-progress');

  const on = joined.match(/^on:\n((?:  .*\n?)+)/m);
  if (!on) bad('no on: block in block style');
  else for (const m of on[1].matchAll(/^  ([a-z_]+):/gm)) if (!['pull_request', 'push'].includes(m[1])) bad(`trigger ${m[1]} is not allowed (only pull_request and push)`);

  // jobs
  const j = code.findIndex((l) => /^jobs:/.test(l));
  if (j < 0) bad('no jobs:');
  else {
    const body = code.slice(j + 1);
    const starts = [];
    body.forEach((l, i) => { const m = l.match(/^  ([A-Za-z0-9_-]+):\s*$/); if (m) starts.push([m[1], i]); });
    if (!starts.length) bad('no job ids at two-space indent');
    starts.forEach(([id, at], k) => {
      const block = body.slice(at + 1, k + 1 < starts.length ? starts[k + 1][1] : undefined).join('\n');
      const ro = block.match(/^    runs-on:\s*(.*)$/m);
      if (!ro) bad(`${id}: no runs-on`);
      else if (!/^(ubuntu-latest|ubuntu-\d\d\.\d\d)$/.test(ro[1].trim())) bad(`${id}: runs-on "${ro[1].trim()}" must be ubuntu-latest or a pinned ubuntu version`);
      if (!/^    timeout-minutes:\s*\d+\s*$/m.test(block)) bad(`${id}: no timeout-minutes`);
      if (/^    uses:/m.test(block)) bad(`${id}: a job may not call a reusable workflow`);
      if (/^    (container|services):/m.test(block)) bad(`${id}: no container or services`);
    });
  }

  // steps: uses pins, checkout credentials
  all.forEach((l, i) => {
    const m = l.match(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/);
    if (!m || /^\s*#/.test(l)) return;
    const [, ref, rest] = m;
    const [name, pin] = ref.split('@');
    if (!ALLOWED_ACTIONS.includes(name)) bad(`uses ${ref}: not on the allow-list (${ALLOWED_ACTIONS.join(', ')})`);
    if (!/^[0-9a-f]{40}$/.test(pin ?? '')) bad(`uses ${ref}: not pinned to a full 40-hex commit SHA`);
    else if (!/#\s*v\d+\.\d+\.\d+/.test(rest)) bad(`uses ${ref}: no "# vX.Y.Z" version comment`);
    if (name === 'actions/checkout') {
      const next = all.slice(i + 1, i + 6).join('\n');
      if (!/persist-credentials:\s*false/.test(next)) bad('actions/checkout must set persist-credentials: false');
    }
  });

  // no ${{ }} inside a run: script
  for (let i = 0; i < code.length; i++) {
    const m = code[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const base = indentOf(code[i]) + (code[i].trimStart().startsWith('- ') ? 2 : 0);
    if (m[2] && !/^[|>][-+]?$/.test(m[2]) && m[2].includes('${{')) bad(`line "${code[i].trim()}": an expression inside run: (use env:)`);
    for (let k = i + 1; k < code.length && (code[k].trim() === '' || indentOf(code[k]) > base); k++) {
      if (code[k].includes('${{')) bad(`line "${code[k].trim()}": an expression inside run: (use env:)`);
    }
  }
  return out;
}

export function workflowFiles(dir) {
  try { return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => join(dir, f)); } catch { return []; }
}

export function checkDir(dir) {
  return workflowFiles(dir).flatMap((p) => checkHosted(readFileSync(p, 'utf8'), p.slice(p.lastIndexOf('.github/') >= 0 ? p.lastIndexOf('.github/') : 0)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dir = process.argv[2] ?? join(root, '.github/workflows');
  const files = workflowFiles(dir);
  const problems = checkDir(dir);
  for (const p of problems) console.error(p);
  if (problems.length) { console.error(`hosted-workflows: ${problems.length} problem(s). See docs/WORKFLOW.md "Hosted checks".`); process.exit(1); }
  console.log(`hosted-workflows: ${files.length} workflow(s), all fork-safe on GitHub-hosted Ubuntu`);
}
