// IDX-774: turn a nightly full-set run into the markdown report. Pure aside from the optional file write.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const REAL = /^real: (.+)$/;
const FLAKE = /^flake: (.+)$/;

/** Parse earlier nightly reports. A night is green when it has no `real:` lines. */
export function readHistory(dir, before, days = 14) {
  const end = Date.parse(`${before}T00:00:00Z`);
  const out = [];
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    const m = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name);
    if (!m) continue;
    const t = Date.parse(`${m[1]}T00:00:00Z`);
    if (!Number.isFinite(t) || t >= end || end - t > days * 24 * 60 * 60 * 1000) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    const real = [];
    const flakes = [];
    for (const line of text.split('\n')) {
      const r = REAL.exec(line);
      const f = FLAKE.exec(line);
      if (r) real.push(r[1]);
      if (f) flakes.push(f[1]);
    }
    out.push({ date: m[1], real, flakes, green: real.length === 0 });
  }
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}

/**
 * results: { suite, packFailed, aloneFailed }[].
 * packFailed && !aloneFailed = load flake. aloneFailed = real.
 * Flake counts include tonight plus the last 14 nights' reports.
 */
export function buildReport({ date, commit, results, history, since, log }) {
  const flakes = results.filter((r) => r.packFailed && !r.aloneFailed).map((r) => r.suite).sort();
  const real = results.filter((r) => r.aloneFailed).map((r) => r.suite).sort();
  const passed = results.filter((r) => !r.packFailed).map((r) => r.suite).sort();
  const counts = new Map(flakes.map((s) => [s, 1]));
  for (const night of history) for (const s of night.flakes) if (counts.has(s)) counts.set(s, counts.get(s) + 1);
  const lines = [
    `# Nightly ${date}`,
    '',
    `commit: ${commit}`,
    `passed: ${passed.length}`,
    ...passed.map((s) => `pass: ${s}`),
    `flakes: ${flakes.length}`,
    ...flakes.map((s) => `flake: ${s} (last 14 nights: ${counts.get(s)})`),
    `real failures: ${real.length}`,
    ...real.map((s) => `real: ${s}`),
  ];
  if (real.length) {
    lines.push('', `commit range since last green night: ${since || '(no green night in the last 14)'}`);
    lines.push('', '```', (log || '').trimEnd(), '```');
  }
  lines.push('');
  return { markdown: lines.join('\n'), real, flakes, passed };
}

export function lastGreen(history) {
  const greens = history.filter((n) => n.green);
  return greens.length ? greens[greens.length - 1].date : null;
}

export function writeReport(path, markdown) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, markdown);
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : '';
}

/** CLI used by nightly.sh: --write --dir D --date YYYY-MM-DD --repo checkout --failed file --alone file */
async function main(argv) {
  if (!argv.includes('--write')) return 0;
  const { execFileSync } = await import('node:child_process');
  const dir = arg(argv, '--dir');
  const date = arg(argv, '--date');
  const repo = arg(argv, '--repo');
  const failed = readFileSync(arg(argv, '--failed'), 'utf8').split('\n').filter(Boolean);
  const alone = new Set(readFileSync(arg(argv, '--alone'), 'utf8').split('\n').filter(Boolean));
  const { loadSuites } = await import('./select-suites.mjs');
  const { MEASUREMENT } = await import('./suite-map.mjs');
  const bad = new Set(failed);
  const names = loadSuites(repo).map((s) => s.name).filter((n) => !MEASUREMENT.includes(n));
  const results = names.map((suite) => ({
    suite,
    packFailed: bad.has(suite),
    aloneFailed: alone.has(suite),
  }));
  const history = readHistory(dir, date, 14);
  const green = lastGreen(history);
  let since = '';
  let log = '';
  if ([...alone].length) {
    let from = '';
    if (green) {
      try {
        const text = readFileSync(join(dir, `${green}.md`), 'utf8');
        const m = /^commit: ([0-9a-f]+)/m.exec(text);
        if (m) from = m[1];
      } catch { /* missing */ }
    }
    const args = from ? ['log', '--first-parent', '--oneline', `${from}..HEAD`] : ['log', '--first-parent', '--oneline', '-40'];
    try { log = execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }); } catch (e) { log = String(e.stderr ?? e.message ?? ''); }
    const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    since = from ? `${from.slice(0, 9)}..${head.slice(0, 9)}` : '(no green night in the last 14)';
  }
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { markdown, real } = buildReport({ date, commit, results, history, since, log });
  const path = join(dir, `${date}.md`);
  writeReport(path, markdown);
  console.error(`[nightly] wrote ${path} real=${real.length}`);
  return real.length ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith('nightly-report.mjs')) process.exit(await main(process.argv.slice(2)));
