#!/usr/bin/env node
// IDX-1416: secret scan (gitleaks) for the merge gate, check:pr and the daily run. Config and the allowlist of known fakes: .gitleaks.toml.
//   node scripts/ci/secret-scan.mjs [--base <ref>] [--worktree] [--repo <dir>]   the commits <ref>..HEAD (default origin/dev); --worktree
//                                                                                also staged, unstaged and untracked files (check:pr)
//   node scripts/ci/secret-scan.mjs --full [--repo <dir>]                         every commit in the history (the daily run)
// A finding prints one line: file, line, rule and commit, never the value (gitleaks --redact, and only those fields are read).
// gitleaks missing (GITLEAKS_BIN, then PATH, then Homebrew): one SKIP line and exit 0; never blocks on a missing tool.
// Exit 0 clean or skipped, 1 a finding, 2 gitleaks itself failed or a bad argument.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The gitleaks binary, or '' when it is not installed. */
export function findGitleaks(env = process.env) {
  if (env.GITLEAKS_BIN !== undefined) return env.GITLEAKS_BIN && existsSync(env.GITLEAKS_BIN) ? env.GITLEAKS_BIN : '';
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) { const p = join(d, 'gitleaks'); if (existsSync(p)) return p; }
  return '';
}

/** Pure: one plain line per finding of a gitleaks JSON report. Reads only file, line, rule and commit: the value never reaches the output. */
export function findingLines(report) {
  return (Array.isArray(report) ? report : []).map((f) => `secret scan: ${f.File}:${f.StartLine}  rule ${f.RuleID}${f.Commit ? `  commit ${String(f.Commit).slice(0, 9)}` : '  (not committed yet)'}`);
}

/** Pure: the gitleaks runs for a mode. Each is { args, label }; the report path is added by the caller. */
export function scanPlan({ full = false, base = 'origin/dev', worktree = false, untracked = [], repo, config }) {
  const common = ['--no-banner', '--redact', '--log-level', 'error', '--exit-code', '1', '--config', config, '--report-format', 'json'];
  if (full) return [{ label: 'history', args: ['git', ...common, repo] }];
  const runs = [{ label: `${base}..HEAD`, args: ['git', ...common, '--log-opts', `${base}..HEAD`, repo] }];
  if (worktree) {
    runs.push({ label: 'staged', args: ['git', ...common, '--staged', repo] });
    runs.push({ label: 'unstaged', args: ['git', ...common, '--pre-commit', repo] });
    for (const f of untracked) runs.push({ label: f, args: ['dir', ...common, join(repo, f)], dir: true });
  }
  return runs;
}

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; }

export function main(argv, env = process.env, log = console.log) {
  const repo = arg(argv, '--repo') || fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const config = join(repo, '.gitleaks.toml');
  const full = argv.includes('--full');
  const base = arg(argv, '--base') || 'origin/dev';
  const bin = findGitleaks(env);
  if (!bin) { log('secret scan: SKIP, gitleaks is not installed on this machine (brew install gitleaks)'); return 0; }
  if (!existsSync(config)) { log(`secret scan: no .gitleaks.toml in ${repo}`); return 2; }
  const t0 = Date.now();
  let untracked = [];
  if (argv.includes('--worktree')) {
    try { untracked = execFileSync('git', ['-C', repo, 'ls-files', '-o', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean); }
    catch { /* not a work tree: the commit scan still runs */ }
  }
  const work = mkdtempSync(join(tmpdir(), 'idx-secret-scan-'));
  const lines = [];
  let broken = '';
  try {
    for (const [i, run] of scanPlan({ full, base, worktree: argv.includes('--worktree'), untracked, repo, config }).entries()) {
      const out = join(work, `${i}.json`);
      // Untracked files get repo-relative names in the report: gitleaks dir reports the path it was given.
      const r = spawnSync(bin, [...run.args, '--report-path', out], { encoding: 'utf8', cwd: repo });
      if (r.status !== 0 && r.status !== 1) { broken = `secret scan: gitleaks failed on ${run.label} (exit ${r.status ?? r.signal}): ${(r.stderr || r.error?.message || '').trim().split('\n').slice(-2).join(' ')}`; break; }
      let report = [];
      try { report = JSON.parse(readFileSync(out, 'utf8')); } catch { /* no report written: nothing found */ }
      if (run.dir) report = report.map((f) => ({ ...f, File: run.label, Commit: '' }));
      lines.push(...findingLines(report));
    }
  } finally { rmSync(work, { recursive: true, force: true }); }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (broken) { log(broken); return 2; }
  const what = full ? 'the whole history' : `${base}..HEAD${argv.includes('--worktree') ? ' and uncommitted files' : ''}`;
  if (!lines.length) { log(`secret scan: clean (${what}, ${secs}s)`); return 0; }
  for (const l of [...new Set(lines)]) log(l);
  log(`secret scan: ${new Set(lines).size} finding(s) in ${what} (${secs}s). Remove the value and rotate the key if it was ever real; a checked fake goes in .gitleaks.toml (one file, its rule, the exact value)`);
  return 1;
}

// realpath: run through a symlinked path (/tmp is /private/tmp on macOS) the plain comparison is false and a security check would exit 0 unrun.
const entry = (() => { try { return process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : ''; } catch { return ''; } })();
if (entry === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) process.exit(main(process.argv.slice(2)));
