#!/usr/bin/env node
// IDX-768: land several PRs onto one branch from origin/main, with a few known conflict fixes.
//   node scripts/batch/land.mjs --prs 604,611,613 [--branch integ-N] [--live] [--push]
// Does not merge the result and does not close the source PRs.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveSuitesRequired, LIVE_OFF_LINE } from '../live-switch.mjs';
import { liveBase, reapStaleRunner, pidAlive } from '../live/runner-lock.mjs';

export const KNOWN_LOAD_FLAKES = ['switch', 'modelmenu', 'sidebar'];
const CHANGELOG = 'packages/protocol/src/changelog.ts';
const MIGRATIONS = 'apps/host/src/db/migrations.ts';
const FRAGMENT_PREFIX = 'packages/protocol/changelog.d/';
const DEFAULT_WT_ROOT = process.env.IDX_WT_ROOT || join(homedir(), 'idx-wt');
const DEFAULT_COMMON = '/private/tmp/claude-501/wave8/common.md';

const HUNK = /<<<<<<<[^\n]*\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>>[^\n]*\n?/g;

export function sessionUrlFrom(text) {
  const urls = String(text ?? '').match(/https:\/\/[^\s)>\]]+/g) ?? [];
  return urls.at(-1)?.replace(/[.,]+$/, '') ?? '';
}

export function ticketKeysFrom(text) {
  return [...new Set(String(text ?? '').match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [])];
}

export function maxHeadlinesFrom(configText) {
  const m = /maxHeadlines:\s*(\d+)/.exec(configText ?? '');
  return m ? Number(m[1]) : 2;
}

function escapeQuote(s) {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function stringLiteralLines(block) {
  const vals = [];
  for (const line of block.split('\n')) {
    if (line.trim() === '') continue;
    const m = /^\s*'((?:\\'|[^'])*)',?\s*$/.exec(line);
    if (!m) return null;
    vals.push(m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
  }
  return vals;
}

function uniq(list) {
  const out = [];
  for (const item of list) if (!out.includes(item)) out.push(item);
  return out;
}

function quotedBlock(vals) {
  if (vals.length === 0) return '';
  return vals.map((s) => `      '${escapeQuote(s)}',`).join('\n') + '\n';
}

function regionOf(before) {
  const keys = ['headlines', 'improved', 'new:', 'fixed', 'removed', 'switches'];
  let best = -1;
  let name = null;
  for (const key of keys) {
    const at = before.lastIndexOf(key);
    if (at > best) { best = at; name = key === 'new:' ? 'new' : key; }
  }
  return name;
}

function insertImproved(text, extras) {
  const fresh = extras.filter((s) => !text.includes(`'${escapeQuote(s)}'`));
  if (fresh.length === 0) return text;
  const block = quotedBlock(fresh);
  const m = /improved:\s*\[/.exec(text);
  if (m) return text.slice(0, m.index + m[0].length) + '\n' + block.replace(/\n$/, '') + text.slice(m.index + m[0].length);
  const h = /headlines:\s*\[[\s\S]*?\],/.exec(text);
  if (!h) return null;
  const added = `    improved: [\n${block}    ],`;
  return text.slice(0, h.index + h[0].length) + '\n' + added + text.slice(h.index + h[0].length);
}

/** NEXT-entry conflict: at most maxHeadlines headlines; the rest join `improved`. */
export function resolveChangelog(text, maxHeadlines) {
  const overflows = [];
  const parts = [];
  let last = 0;
  let unresolved = false;
  HUNK.lastIndex = 0;
  let m;
  while ((m = HUNK.exec(text))) {
    parts.push(text.slice(last, m.index));
    const region = regionOf(text.slice(0, m.index));
    const ours = stringLiteralLines(m[1]);
    const theirs = stringLiteralLines(m[2]);
    if (!ours || !theirs || (region !== 'headlines' && region !== 'improved')) {
      unresolved = true;
      parts.push(m[0]);
    } else if (region === 'headlines') {
      const union = uniq([...ours, ...theirs]);
      parts.push(quotedBlock(union.slice(0, maxHeadlines)));
      overflows.push(...union.slice(maxHeadlines));
    } else {
      parts.push(quotedBlock(uniq([...ours, ...theirs, ...overflows])));
      overflows.length = 0;
    }
    last = m.index + m[0].length;
  }
  if (unresolved) return { status: 'unresolved' };
  parts.push(text.slice(last));
  let out = parts.join('');
  if (overflows.length) {
    const next = insertImproved(out, overflows);
    if (next == null) return { status: 'unresolved' };
    out = next;
  }
  if (out.includes('<<<<<<<')) return { status: 'unresolved' };
  const capped = capHeadlines(out, maxHeadlines);
  if (capped == null) return { status: 'unresolved' };
  return { status: 'resolved', text: capped, how: `changelog: kept ${maxHeadlines} headlines (CHANGELOG_LIMITS.maxHeadlines); extra headlines moved into improved` };
}

/** The whole NEXT headlines list, not only the conflict hunk, stays within the cap. */
function capHeadlines(text, maxHeadlines) {
  const m = /headlines:\s*\[([\s\S]*?)\]/.exec(text);
  if (!m) return text;
  const vals = stringLiteralLines(m[1]);
  if (!vals || vals.length <= maxHeadlines) return text;
  const keep = vals.slice(0, maxHeadlines);
  const extra = vals.slice(maxHeadlines);
  const out = text.slice(0, m.index) + `headlines: [\n${quotedBlock(keep)}    ]` + text.slice(m.index + m[0].length);
  return insertImproved(out, extra);
}

function parseImport(block) {
  const compact = block.replace(/\s+/g, ' ').trim();
  const m = /^import\s+(type\s+)?\{\s*([^}]*)\}\s+from\s+(['"][^'"]+['"])\s*;?$/.exec(compact);
  if (!m) return null;
  return { type: m[1] ?? '', names: m[2].split(',').map((s) => s.trim()).filter(Boolean), from: m[3] };
}

/** A conflict where both sides only add names to the same import: union the names. */
export function resolveImports(text) {
  const parts = [];
  let last = 0;
  let any = false;
  HUNK.lastIndex = 0;
  let m;
  while ((m = HUNK.exec(text))) {
    const a = parseImport(m[1]);
    const b = parseImport(m[2]);
    if (!a || !b || a.from !== b.from || a.type !== b.type) return null;
    const names = uniq([...a.names, ...b.names]);
    parts.push(text.slice(last, m.index));
    parts.push(`import ${a.type}{ ${names.join(', ')} } from ${a.from};\n`);
    last = m.index + m[0].length;
    any = true;
  }
  if (!any) return null;
  parts.push(text.slice(last));
  const out = parts.join('');
  if (out.includes('<<<<<<<')) return null;
  return { status: 'resolved', text: out, how: 'import: union of added names' };
}

export function resolveFragmentLines(text) {
  const out = text.replace(HUNK, (_all, ours, theirs) => {
    const lines = [];
    const seen = new Set();
    for (const line of `${ours}${theirs}`.split('\n')) {
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
    while (lines.length && lines.at(-1) === '') lines.pop();
    return `${lines.join('\n')}\n`;
  });
  try { JSON.parse(out); } catch { return { status: 'unresolved' }; }
  if (out.includes('<<<<<<<')) return { status: 'unresolved' };
  return { status: 'resolved', text: out, how: 'changelog fragment: union of lines' };
}

/**
 * Two PRs that both add a migration at the same array slot claim the same version number
 * (index i upgrades user_version i -> i+1). Never renumber.
 */
export function migrationClash(text) {
  const versions = [];
  HUNK.lastIndex = 0;
  let m;
  while ((m = HUNK.exec(text))) {
    const adds = (side) => /`|\bALTER\b|\bCREATE\b|\bINSERT\b/.test(side);
    if (adds(m[1]) && adds(m[2])) {
      const before = text.slice(0, m.index);
      const opens = (before.match(/^\s*`\s*$/gm) || []).length;
      const sideOpens = /^\s*`\s*$/m.test(m[1]) || /^\s*`\s*$/m.test(m[2]);
      versions.push(sideOpens ? opens + 1 : Math.max(opens, 1));
    }
  }
  return { stop: text.includes('<<<<<<<'), versions };
}

export function resolveConflicts(relPath, text, maxHeadlines) {
  if (!text.includes('<<<<<<<')) return { status: 'clean', text };
  if (relPath === MIGRATIONS) {
    const clash = migrationClash(text);
    const which = clash.versions.length ? clash.versions.map((v) => `version ${v}`).join(', ') : 'an unknown version';
    return { status: 'stop', how: `STOP ${relPath}: both sides add ${which}. Not renumbering.` };
  }
  if (relPath === CHANGELOG) return resolveChangelog(text, maxHeadlines);
  if (relPath.startsWith(FRAGMENT_PREFIX) && relPath.endsWith('.json')) return resolveFragmentLines(text);
  if (relPath.endsWith('.ts') || relPath.endsWith('.tsx') || relPath.endsWith('.mts')) {
    const imp = resolveImports(text);
    if (imp) return imp;
  }
  return { status: 'unresolved' };
}

export function failedSuites(output) {
  const names = [];
  for (const line of String(output).split('\n')) {
    const m = /\bFAIL\s+live:(\S+)/.exec(line);
    if (m && !names.includes(m[1])) names.push(m[1]);
  }
  return names;
}

export function suiteCounts(output) {
  let ok = 0;
  let fail = 0;
  const seen = new Set();
  for (const line of String(output).split('\n')) {
    const m = /\b(ok|FAIL)\s+live:(\S+)/.exec(line);
    if (!m || seen.has(m[2])) continue;
    seen.add(m[2]);
    if (m[1] === 'ok') ok += 1; else fail += 1;
  }
  return { passed: ok, total: ok + fail };
}

/** PASSES ALONE on the known list is a load flake. FAILS ALONE is real. */
export function classifySuite(name, aloneCode) {
  if (aloneCode === 0) {
    const known = KNOWN_LOAD_FLAKES.includes(name);
    return { name, verdict: 'PASSES ALONE', kind: known ? 'load flake' : 'passes alone (not on the known flake list)' };
  }
  return { name, verdict: 'FAILS ALONE', kind: 'real' };
}

export function findPinnedDocTests(root) {
  const hits = [];
  const roots = ['apps', 'packages', 'scripts'].map((d) => join(root, d)).filter((d) => existsSync(d));
  const walk = (dir) => {
    for (const ent of readdirSync(dir)) {
      if (ent === 'node_modules' || ent === 'dist' || ent === 'release') continue;
      const p = join(dir, ent);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { walk(p); continue; }
      if (!/\.test\.(ts|tsx|mts|js|mjs|jsx)$/.test(ent)) continue;
      let text;
      try { text = readFileSync(p, 'utf8'); } catch { continue; }
      if (!text.includes('readFileSync') || !text.includes('.toBe(')) continue;
      if (!/render[A-Z]\w*\(/.test(text)) continue;
      if (!text.includes('.md') && !text.includes('docs/')) continue;
      const docs = [...text.matchAll(/['"`]([^'"`\n]+\.md)['"`]/g)].map((x) => x[1]);
      hits.push({ file: relative(root, p), docs });
    }
  };
  for (const dir of roots) walk(dir);
  return hits;
}

function realExec(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function stamp() {
  return new Date().toISOString();
}

async function step(name, steps, fn) {
  const start = stamp();
  const t0 = Date.now();
  console.log(`[${start}] start ${name}`);
  const value = await fn();
  const ms = Date.now() - t0;
  const end = stamp();
  console.log(`[${end}] done ${name} (${ms}ms)`);
  steps.push({ name, start, end, ms });
  return value;
}

function parseArgs(argv) {
  const out = { prs: [], branch: '', live: false, push: false, common: DEFAULT_COMMON, worktreeRoot: DEFAULT_WT_ROOT, checks: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--prs') out.prs = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--branch') out.branch = argv[++i] ?? '';
    else if (a === '--live') out.live = true;
    else if (a === '--push') out.push = true;
    else if (a === '--common') out.common = argv[++i] ?? '';
    else if (a === '--worktree-root') out.worktreeRoot = argv[++i] ?? '';
    else if (a === '--skip-checks') out.checks = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (out.prs.length === 0 || out.prs.some((n) => !/^\d+$/.test(n))) throw new Error('--prs needs a comma list of PR numbers');
  return out;
}

async function git(exec, cwd, args, env) {
  const r = await exec('git', ['-C', cwd, ...args], { env });
  return r;
}

export async function land(options) {
  const exec = options.exec ?? realExec;
  const env = options.env;
  const repo = options.repo;
  const prs = options.prs;
  const steps = [];
  const notes = [];
  const resolved = [];
  let failed = false;
  let wt = '';
  let branch = options.branch || `integ-${Date.now()}`;

  const run = async (name, fn) => step(name, steps, fn);

  await run(`1 fetch origin main and pull heads (${prs.join(', ')})`, async () => {
    if (options.localRefs) {
      for (const n of prs) {
        const src = options.localRefs[n];
        if (!src) throw new Error(`no local ref for PR ${n}`);
        const r = await git(exec, repo, ['update-ref', `refs/rev/${n}`, src], env);
        if (r.code !== 0) throw new Error(r.stderr || r.stdout);
      }
      return;
    }
    let r = await git(exec, repo, ['fetch', 'origin', 'main'], env);
    if (r.code !== 0) throw new Error(r.stderr || r.stdout);
    for (const n of prs) {
      r = await git(exec, repo, ['fetch', 'origin', `+pull/${n}/head:refs/rev/${n}`], env);
      if (r.code !== 0) throw new Error(`fetch PR ${n}: ${r.stderr || r.stdout}`);
    }
  });

  await run('2 worktree and merges', async () => {
    const wtRoot = options.worktreeRoot ?? DEFAULT_WT_ROOT;
    mkdirSync(wtRoot, { recursive: true });
    wt = join(wtRoot, `W-batch-${Date.now()}`);
    if (existsSync(wt)) throw new Error(`refuse to reuse worktree ${wt}`);
    let r = await git(exec, repo, ['worktree', 'add', '-b', branch, wt, 'origin/main'], env);
    if (r.code !== 0) throw new Error(r.stderr || r.stdout);
    if (options.afterWorktree) await options.afterWorktree(wt);
    r = await git(exec, wt, ['status', '--porcelain'], env);
    if (r.code !== 0) throw new Error(r.stderr || r.stdout);
    if (r.stdout.trim()) throw new Error(`refuse to run in a dirty worktree ${wt}:\n${r.stdout}`);
    let maxHeadlines = 2;
    const shown = await git(exec, repo, ['show', 'origin/main:packages/protocol/src/config.ts'], env);
    if (shown.code === 0) maxHeadlines = maxHeadlinesFrom(shown.stdout);
    else if (existsSync(join(wt, 'packages/protocol/src/config.ts'))) {
      maxHeadlines = maxHeadlinesFrom(readFileSync(join(wt, 'packages/protocol/src/config.ts'), 'utf8'));
    }
    for (const n of prs) {
      const ref = `refs/rev/${n}`;
      console.log(`[${stamp()}] merge PR ${n} (${ref})`);
      r = await git(exec, wt, ['merge', '--no-edit', ref], env);
      if (r.code === 0) { notes.push(`PR ${n}: merged cleanly`); continue; }
      const files = await git(exec, wt, ['diff', '--name-only', '--diff-filter=U'], env);
      const list = files.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
      if (list.length === 0) throw new Error(`merge PR ${n} failed: ${r.stderr || r.stdout}`);
      const left = [];
      for (const file of list) {
        console.log(`[${stamp()}] conflict ${file}`);
        const abs = join(wt, file);
        const before = readFileSync(abs, 'utf8');
        const result = resolveConflicts(file, before, maxHeadlines);
        if (result.status === 'stop') {
          console.log(result.how);
          left.push(`${file}: ${result.how}`);
          failed = true;
          break;
        }
        if (result.status !== 'resolved') {
          left.push(file);
          continue;
        }
        writeFileSync(abs, result.text);
        const add = await git(exec, wt, ['add', '--', file], env);
        if (add.code !== 0) throw new Error(add.stderr || add.stdout);
        resolved.push({ pr: n, file, how: result.how });
        console.log(`[${stamp()}] resolved ${file}: ${result.how}`);
      }
      if (left.length || failed) {
        failed = true;
        notes.push(`PR ${n}: stopped. Left: ${left.join('; ') || '(see above)'}`);
        console.log(`[${stamp()}] stop. Unresolved:\n${left.map((f) => `  ${f}`).join('\n')}`);
        break;
      }
      const commit = await git(exec, wt, ['commit', '--no-edit'], env);
      if (commit.code !== 0) throw new Error(commit.stderr || commit.stdout);
      notes.push(`PR ${n}: merged after known resolutions`);
    }
  });

  const pinned = findPinnedDocTests(options.scanRoot ?? (wt || repo));
  if (!failed && options.checks !== false) {
    try {
      await run('3 regenerate pinned docs', async () => {
        for (const hit of pinned) console.log(`[${stamp()}] pinned test ${hit.file}${hit.docs.length ? ` (${hit.docs.join(', ')})` : ''}`);
        const pnpm = async (dir, args, envExtra) => {
          const r = await exec('pnpm', ['--dir', dir, ...args], { env: { ...env, ...envExtra } });
          if (r.code !== 0) throw new Error(r.stderr || r.stdout);
          return r;
        };
        // The guide test helper needs installed packages, so install runs before the renderer test.
        await pnpm(wt, ['install', '--frozen-lockfile']);
        notes.push('pnpm install --frozen-lockfile (before doc regen, so the guide test helper can load)');
        await pnpm(join(wt, 'apps/renderer'), ['exec', 'vitest', 'run', 'src/settings/knowledgeTransfer.test.tsx', '-t', 'docs/KT.md'], { UPDATE_KT: '1' });
        notes.push('docs/KT.md regenerated via renderKnowledgeTransfer (knowledgeTransfer.test.tsx)');
        await pnpm(join(wt, 'packages/protocol'), ['exec', 'vitest', 'run', 'test/working-rules.test.ts', '-t', 'shipped markdown'], { UPDATE_RULES_MD: '1' });
        notes.push('working-rules.default.md regenerated via renderDefaultMarkdown where that test compares it');
      });
      await run('4 pnpm install, build, typecheck, test', async () => {
        for (const args of [
          ['install', '--frozen-lockfile'],
          ['build'],
          ['typecheck'],
          ['test'],
        ]) {
          console.log(`[${stamp()}] pnpm ${args.join(' ')}`);
          const r = await exec('pnpm', ['--dir', wt, ...args], { env });
          if (r.code !== 0) throw new Error(`pnpm ${args[0]} failed\n${r.stderr || r.stdout}`);
        }
      });
    } catch (err) {
      failed = true;
      notes.push(String(err.message || err).split('\n')[0]);
    }
  } else if (!failed) {
    notes.push('checks skipped');
    for (const hit of pinned) notes.push(`pinned test (not regenerated): ${hit.file}`);
  }

  const liveReport = [];
  // IDX-1638: with the live switch off a --live request is skipped, with one plain note.
  const liveOn = options.live && (options.liveRequired ?? liveSuitesRequired());
  if (options.live && !liveOn) { console.log(`[${stamp()}] ${LIVE_OFF_LINE}: skipped step 5 (--live)`); notes.push(LIVE_OFF_LINE); }
  if (!failed && liveOn) {
    try {
    await run('5 pnpm live:affected --full, then rerun failures alone', async () => {
      const busy = reapStaleRunner(liveBase(env), pidAlive);
      if (busy && !busy.pending) throw new Error(`another live run is already going (pid ${busy.pid}). Stop it with scripts/live/stop-all.sh. Refusing to start a second full live run.`);
      if (busy?.pending) throw new Error('another live run is already going (runner lock is still being written). Stop it with scripts/live/stop-all.sh.');
      const full = await exec('pnpm', ['--dir', wt, 'live:affected', '--full'], { env });
      const output = `${full.stdout}\n${full.stderr}`;
      const counts = suiteCounts(output);
      notes.push(`suites ${counts.passed}/${counts.total}`);
      const bad = failedSuites(output);
      for (const name of bad) {
        console.log(`[${stamp()}] rerun live:${name} alone`);
        const again = await exec('pnpm', ['--dir', wt, `live:${name}`], { env });
        const row = classifySuite(name, again.code);
        liveReport.push(row);
        console.log(`[${stamp()}] live:${name} ${row.verdict} (${row.kind})`);
      }
      if (liveReport.some((r) => r.kind === 'real')) failed = true;
    });
    } catch (err) {
      failed = true;
      notes.push(String(err.message || err).split('\n')[0]);
    }
  }

  const keys = [];
  if (wt) {
    for (const n of prs) {
      const log = await git(exec, repo, ['log', '--format=%s%n%b', `origin/main..refs/rev/${n}`], env);
      let text = log.stdout;
      if (!options.localRefs) {
        const view = await exec('gh', ['pr', 'view', String(n), '--repo', 'emberyard/idx', '--json', 'title,body'], { env });
        if (view.code === 0) text += `\n${view.stdout}`;
      }
      for (const k of ticketKeysFrom(text)) if (!keys.includes(k)) keys.push(k);
    }
  }
  let session = '';
  if (options.sessionText != null) session = sessionUrlFrom(options.sessionText);
  else if (options.common && existsSync(options.common)) session = sessionUrlFrom(readFileSync(options.common, 'utf8'));

  const title = keys.length ? `Land ${keys.join(', ')}` : `Land PRs ${prs.join(', ')}`;
  const bodyPath = `/tmp/land-${branch}-body.md`;
  const body = [`Merges ${prs.map((n) => `#${n}`).join(', ')} in that order.`, '', session].join('\n');
  const summaryPath = `/tmp/land-${branch}.md`;
  const flakes = liveReport.filter((r) => r.kind === 'load flake');
  const reals = liveReport.filter((r) => r.kind === 'real');
  const countsLine = notes.find((n) => n.startsWith('suites ')) ?? (liveOn ? 'suites 0/0' : 'suites not run');
  const lines = [
    `# Land ${branch}`,
    '',
    `PRs merged: ${prs.join(', ')}`,
    `Ticket keys: ${keys.join(', ') || '(none found on the PR commits)'}`,
    '',
    '## Conflicts',
    ...(resolved.length ? resolved.map((r) => `- PR ${r.pr} \`${r.file}\`: ${r.how}`) : ['- none auto-resolved']),
    ...notes.filter((n) => n.includes('stopped') || n.includes('cleanly') || n.includes('known')).map((n) => `- ${n}`),
    '',
    '## Pinned docs (tests that compare a checked-in doc to a generator)',
    ...(pinned.length ? pinned.map((h) => `- \`${h.file}\`${h.docs.length ? `: ${h.docs.join(', ')}` : ''}`) : ['- none found']),
    '',
    '## Step durations',
    ...steps.map((s) => `- ${s.name}: ${s.ms}ms (${s.start} → ${s.end})`),
    '',
    `## Suites`,
    countsLine,
    `Load flakes: ${flakes.map((f) => f.name).join(', ') || 'none'}`,
    `Real failures: ${reals.map((f) => f.name).join(', ') || 'none'}`,
    ...liveReport.map((r) => `- live:${r.name} ${r.verdict} — ${r.kind}`),
    '',
    '## PR body',
    body,
    '',
    '## Push and open the PR (do not merge; do not close the source PRs)',
    '```',
    `git -C ${wt} push -u origin ${branch}`,
    `gh pr create --repo emberyard/idx --base main --head ${branch} --title ${JSON.stringify(title)} --body-file ${bodyPath}`,
    '```',
    '',
  ];
  const summary = lines.join('\n');
  if (options.writeSummary !== false) {
    writeFileSync(summaryPath, summary);
    writeFileSync(bodyPath, `${body}\n`);
  }
  console.log(summary);

  if (!failed && options.push) {
    await run('6 push and open one PR', async () => {
      const push = await git(exec, wt, ['push', '-u', 'origin', branch], env);
      if (push.code !== 0) throw new Error(push.stderr || push.stdout);
      const pr = await exec('gh', ['pr', 'create', '--repo', 'emberyard/idx', '--base', 'main', '--head', branch, '--title', title, '--body-file', bodyPath], { env });
      if (pr.code !== 0) throw new Error(pr.stderr || pr.stdout);
      notes.push(pr.stdout.trim());
    });
  }

  return { failed, wt, branch, steps, resolved, notes, liveReport, summary, summaryPath, title, keys, pinned };
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (err) { console.error(err.message); process.exit(2); }
  const repo = process.cwd();
  try {
    const result = await land({ ...opts, repo, scanRoot: undefined });
    process.exit(result.failed ? 1 : 0);
  } catch (err) {
    console.error(err?.stack || String(err));
    process.exit(1);
  }
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) await main();
