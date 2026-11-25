#!/usr/bin/env node
// IDX-1416: secret scan (gitleaks) for the merge gate, check:pr and the daily run. Config and the allowlist of known fakes: .gitleaks.toml.
//   node scripts/ci/secret-scan.mjs [--base <ref>] [--worktree] [--repo <dir>]   the commits <ref>..HEAD (default origin/dev); --worktree
//                                                                                also staged, unstaged and untracked files (check:pr)
//   node scripts/ci/secret-scan.mjs --full [--repo <dir>]                         every commit in the history (the daily run)
// A finding prints one line: file, line, rule and commit, never the value (gitleaks --redact, and only those fields are read).
// gitleaks missing (GITLEAKS_BIN, then PATH, then Homebrew): one SKIP line and exit 0; never blocks on a missing tool.
// Fails closed: gitleaks exits 1 on a fatal error too (a bad config) and 0 when git log fails (a bad range), so a run counts only when it
// wrote its report and logged no error; otherwise exit 2. The base must resolve to a commit.
// Exit 0 clean or skipped, 1 a finding, 2 gitleaks itself failed, the base is unknown, or a bad argument.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The gitleaks binary, or '' when it is not installed. */
export function findGitleaks(env = process.env) {
  if (env.GITLEAKS_BIN !== undefined) return env.GITLEAKS_BIN && existsSync(env.GITLEAKS_BIN) ? env.GITLEAKS_BIN : '';
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) { const p = join(d, 'gitleaks'); if (existsSync(p)) return p; }
  return '';
}

/** Pure: why a gitleaks run does not count ('' when it does): an exit other than 0/1, no report, or an error in its log. */
export function brokenRun({ status, stderr = '', reported }) {
  if (status !== 0 && status !== 1) return `exit ${status}`;
  if (!reported) return 'no report written';
  const err = String(stderr).split('\n').filter((l) => /\b(ERR|FTL)\b/.test(l));
  return err.length ? err.slice(0, 2).join(' ').replace(/\s+/g, ' ').trim() : '';
}

/** Pure: one plain line per finding of a gitleaks JSON report. Reads only file, line, rule and commit: the value never reaches the output. */
export function findingLines(report) {
  return (Array.isArray(report) ? report : []).map((f) => `secret scan: ${f.File}:${f.StartLine}  rule ${f.RuleID}${f.Commit ? `  commit ${String(f.Commit).slice(0, 9)}` : '  (not committed yet)'}`);
}

/** Pure: the gitleaks runs for a mode. Each is { args, label, cwd? }; the report path is added by the caller. untrackedDir: a copy of the
 *  untracked files at their repo paths, scanned in one run from inside it, so the report (and the allowlist) see repo-relative paths. */
export function scanPlan({ full = false, base = 'origin/dev', worktree = false, untrackedDir = '', repo, config }) {
  // --ignore-gitleaks-allow: an inline "gitleaks:allow" comment never silences a finding; allowing is only .gitleaks.toml (file, rule, value).
  const common = ['--no-banner', '--no-color', '--ignore-gitleaks-allow', '--redact', '--log-level', 'error', '--exit-code', '1', '--config', config, '--report-format', 'json'];
  if (full) return [{ label: 'history', args: ['git', ...common, repo] }];
  const runs = [{ label: `${base}..HEAD`, args: ['git', ...common, '--log-opts', `${base}..HEAD`, repo] }];
  if (worktree) {
    runs.push({ label: 'staged', args: ['git', ...common, '--staged', repo] });
    runs.push({ label: 'unstaged', args: ['git', ...common, '--pre-commit', repo] });
    if (untrackedDir) runs.push({ label: 'untracked files', args: ['dir', ...common, '.'], cwd: untrackedDir, dir: true });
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
  // gitleaks always reads a .gitleaksignore (finding fingerprints) from the folder it scans, whatever -i says: one would silence findings
  // outside .gitleaks.toml, so any such file (committed, untracked or ignored at the root) stops the scan.
  let ignores = [];
  // Tracked and untracked-not-ignored, by pathspec (fast: -o with --exclude-standard never walks node_modules); an ignored one at the root by stat.
  const ls = (extra) => execFileSync('git', ['-C', repo, 'ls-files', '-z', ...extra, '--', ':(glob)**/.gitleaksignore'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  try { ignores = [...ls(['-c']), ...ls(['-o', '--exclude-standard'])]; } catch { /* not a git repo: the base check below says so */ }
  if (existsSync(join(repo, '.gitleaksignore'))) ignores.push('.gitleaksignore');
  if (ignores.length) { log(`secret scan: ${[...new Set(ignores)].join(', ')} found: allowing is only in .gitleaks.toml (one file, its rule, the exact value); remove it, nothing was scanned`); return 2; }
  if (!full) {
    try { execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`], { stdio: 'ignore' }); }
    catch { log(`secret scan: the base ${base} is not a commit here (git fetch origin dev), nothing was scanned`); return 2; }
  }
  const work = mkdtempSync(join(tmpdir(), 'idx-secret-scan-'));
  const lines = [];
  let broken = '';
  try {
    let untrackedDir = '';
    if (argv.includes('--worktree')) {
      // -z: names are not quoted, so non-ASCII paths are found. Regular files only (a symlink or a folder is not content to scan).
      const untracked = execFileSync('git', ['-C', repo, 'ls-files', '-z', '-o', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean);
      const files = untracked.filter((f) => { try { return lstatSync(join(repo, f)).isFile(); } catch { return false; } });
      if (files.length) {
        untrackedDir = join(work, 'untracked');
        for (const f of files) { mkdirSync(dirname(join(untrackedDir, f)), { recursive: true }); copyFileSync(join(repo, f), join(untrackedDir, f)); }
      }
    }
    for (const [i, run] of scanPlan({ full, base, worktree: argv.includes('--worktree'), untrackedDir, repo, config }).entries()) {
      const out = join(work, `${i}.json`);
      const r = spawnSync(bin, [...run.args, '--report-path', out], { encoding: 'utf8', cwd: run.cwd ?? repo });
      const why = r.error ? r.error.message : brokenRun({ status: r.status, stderr: r.stderr, reported: existsSync(out) });
      if (why) { broken = `secret scan: gitleaks failed on ${run.label} (${why}), nothing counts as scanned`; break; }
      let report;
      try { report = JSON.parse(readFileSync(out, 'utf8')); } catch { broken = `secret scan: gitleaks wrote an unreadable report on ${run.label}`; break; }
      if (run.dir) report = report.map((f) => ({ ...f, File: String(f.File).replace(/^\.\//, ''), Commit: '' }));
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
