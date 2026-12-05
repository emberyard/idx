// IDX-542: promote.sh is the only thing that makes a release public, so its gates are tested against a fake `gh` (fixtures, no network).
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const PROMOTE = join(ROOT, 'scripts/release/promote.sh');
const PUBLISH = join(ROOT, 'scripts/release/publish-draft.sh');
const ASSETS = (v: string) => [`IDX-${v}-arm64-mac.zip`, `IDX-${v}-arm64-mac.zip.blockmap`, `IDX-${v}-arm64.dmg`, `IDX-${v}-arm64.dmg.blockmap`, 'latest-mac.yml'].sort().join(',');

/** Fake gh: prints the fixture file named after the endpoint (/ ? = & become _); logs every call; after a PATCH, `<fixture>.after` wins. */
function setup(fixtures: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-promote-test-'));
  const gh = `#!/usr/bin/env bash
FAKE="${dir}"
echo "$@" >> "$FAKE/calls.log"
args=("$@"); ep=""; for a in "\${args[@]:1}"; do case "$a" in -*) ;; *) ep="$a"; break ;; esac; done
name="$(printf '%s' "$ep" | tr '/?=&' '____')"
if [ -f "$FAKE/$name.raw" ]; then
  jqargs=()
  f=""
  for ((i=0;i<\${#args[@]};i++)); do
    if [ "\${args[$i]}" = "--arg" ]; then jqargs+=(--arg "\${args[$((i+1))]}" "\${args[$((i+2))]}"); fi
    if [ "\${args[$i]}" = "--jq" ]; then f="\${args[$((i+1))]}"; fi
  done
  jq -r "\${jqargs[@]}" "$f" "$FAKE/$name.raw"
  exit 0
fi
if grep -q -- '-X PATCH' "$FAKE/calls.log" && [ -f "$FAKE/$name.after" ]; then cat "$FAKE/$name.after"; exit 0; fi
[ -f "$FAKE/$name" ] && cat "$FAKE/$name"
exit 0
`;
  writeFileSync(join(dir, 'gh'), gh); chmodSync(join(dir, 'gh'), 0o755);
  for (const [k, v] of Object.entries(fixtures)) writeFileSync(join(dir, k), v);
  return dir;
}
// IDX-1638: the live switch is on for the existing gate tests (they test the requirement itself); the off state has its own tests below.
const run = (dir: string, args: string[], script = PROMOTE, extra: Record<string, string> = {}) => {
  const r = spawnSync('bash', [script, ...args], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, IDX_REPO: 'o/idx', IDX_FEED_REPO: 'o/feed', IDX_RELEASE_GATE: 'github', IDX_LIVE_SUITES_REQUIRED: '1', ...extra }, encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  return { code: r.status, out, result: /RESULT: (.*)/.exec(out)?.[1] ?? '', calls: existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8') : '' };
};
const base = (over: Record<string, string> = {}) => ({
  'repos_o_idx_commits_v0.1.42': 'abc1234567890',
  'repos_o_feed_releases_per_page_100': `77 true ${ASSETS('0.1.42')}`,
  'repos_o_feed_releases_latest': 'v0.1.41',
  'repos_o_idx_commits_abc1234567890_statuses_per_page_100': 'success',
  'repos_o_idx_commits_abc1234567890_check-runs_per_page_100': 'completed success',
  ...over,
});

describe('promote.sh gates', { timeout: 20_000 }, () => {
  it('promotes when the draft is complete and regression is success', () => {
    const d = setup(base({ 'repos_o_feed_releases_latest.after': 'v0.1.42' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toBe('PROMOTED'); expect(r.code).toBe(0);
    expect(r.calls).toMatch(/-X PATCH repos\/o\/feed\/releases\/77 -F draft=false -f make_latest=true/);
  });
  it('does nothing while the draft is missing assets (build not finished)', () => {
    const d = setup(base({ 'repos_o_feed_releases_per_page_100': '77 true IDX-0.1.42-arm64.dmg' }));
    const r = run(d, ['v0.1.42']);
    expect(r.result).toMatch(/^NOT_READY \(draft assets incomplete/); expect(r.code).toBe(0); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('finds an untagged draft by its name and sets tag_name when publishing (IDX-852)', () => {
    const raw = JSON.stringify([
      { id: 88, tag_name: 'untagged-0bca368873b1456ac49d', name: 'v0.1.42', draft: true, assets: ASSETS('0.1.42').split(',').map((n) => ({ name: n, state: 'uploaded' })) },
      { id: 77, tag_name: 'v0.1.41', name: 'v0.1.41', draft: false, assets: [] },
    ]);
    const d = setup(base({ 'repos_o_feed_releases_per_page_100': '', 'repos_o_feed_releases_per_page_100.raw': raw, 'repos_o_feed_releases_latest.after': 'v0.1.42' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toBe('PROMOTED');
    expect(r.calls).toMatch(/-X PATCH repos\/o\/feed\/releases\/88 -F draft=false -f make_latest=true -f tag_name=v0.1.42 -f target_commitish=main/);
  });
  it('does nothing while the release does not exist yet', () => {
    const d = setup(base({ 'repos_o_feed_releases_per_page_100': '' }));
    expect(run(d, ['0.1.42']).result).toMatch(/^NOT_READY/);
  });
  for (const st of ['pending', 'missing', '']) {
    it(`does nothing while regression is '${st || 'unreadable'}'`, () => {
      const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': st }));
      const r = run(d, ['0.1.42']);
      expect(r.code).toBe(st === '' ? 1 : 0); expect(r.calls).not.toMatch(/PATCH/);
      expect(r.result).toMatch(st === '' ? /^REFUSED/ : /^NOT_READY/);
    });
  }
  for (const st of ['failure', 'error']) {
    it(`refuses when regression is ${st}`, () => {
      const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': st }));
      const r = run(d, ['0.1.42']);
      expect(r.result).toMatch(/^REFUSED/); expect(r.code).toBe(1); expect(r.calls).not.toMatch(/PATCH/);
    });
  }
  it('does not promote while the CI gate is still pending (IDX-771)', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_check-runs_per_page_100': 'in_progress ' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toMatch(/^NOT_READY \(CI gate/); expect(r.code).toBe(0); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('refuses to promote when the CI gate is red (IDX-771)', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_check-runs_per_page_100': 'completed failure' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toMatch(/^REFUSED \(CI gate/); expect(r.code).toBe(1); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('dry run checks the gates but never publishes', () => {
    const r = run(setup(base()), ['0.1.42', '--dry-run']);
    expect(r.result).toBe('DRY_RUN (would promote)'); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('is idempotent: an already published Latest is reported, not touched', () => {
    const d = setup(base({ 'repos_o_feed_releases_per_page_100': `77 false ${ASSETS('0.1.42')}`, 'repos_o_feed_releases_latest': 'v0.1.42' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toBe('ALREADY'); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('never moves Latest backwards', () => {
    const d = setup(base({ 'repos_o_feed_releases_latest': 'v0.1.50' }));
    const r = run(d, ['0.1.42']);
    expect(r.result).toMatch(/^REFUSED \(Latest is v0.1.50/); expect(r.calls).not.toMatch(/PATCH/);
  });
  it('refuses a tag that does not resolve', () => {
    const d = setup(base({ 'repos_o_idx_commits_v0.1.42': '' }));
    expect(run(d, ['0.1.42']).result).toMatch(/^REFUSED/);
  });
  it('refuses a tag whose first line is a version and the rest is jq', () => {
    const tag = 'v0.1.42\n" or "" or "';
    for (const script of [PROMOTE, PUBLISH]) {
      const r = run(setup(base()), [tag], script);
      expect(r.code, script).toBe(2);
      expect(r.out).toMatch(/bad tag/);
      expect(r.calls).toBe('');
    }
  });
  it('names a hyphenated failed suite in full', () => {
    const sh = readFileSync(join(ROOT, 'scripts/release/regression.sh'), 'utf8');
    const fn = sh.slice(sh.indexOf('failed_suites()'), sh.indexOf('run_cmd()'));
    const dir = mkdtempSync(join(tmpdir(), 'idx-failed-suites-'));
    const log = join(dir, 'log');
    writeFileSync(log, '  FAIL live:context-changes  12s\n  FAIL live:dock  3s\n');
    const r = spawnSync('bash', ['-c', `${fn}\nfailed_suites ${JSON.stringify(log)}`], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('context-changes,dock');
  });
  it('the three release scripts parse', () => {
    for (const f of ['promote.sh', 'regression.sh', 'release-watch.sh', 'publish-draft.sh']) expect(spawnSync('bash', ['-n', join(ROOT, 'scripts/release', f)]).status, f).toBe(0);
    const watch = readFileSync(join(ROOT, 'scripts/release/release-watch.sh'), 'utf8');
    const decide = watch.indexOf('parallel-policy.mjs" may-promote');
    const promote = watch.indexOf('bash "$HERE/promote.sh" "$TAG" || true');
    const publish = watch.indexOf('bash "$HERE/publish-draft.sh"');
    expect(decide).toBeGreaterThan(-1);
    expect(decide).toBeLessThan(promote);
    expect(decide).toBeLessThan(publish);
    expect(watch).toContain('NOT PUBLISHED');
    expect(watch).not.toContain("regression is the agent's job");
    // IDX-1634: the local-proof path also decides before it promotes.
    expect(watch.indexOf('local-proof.mjs" "${PARGS[@]}"')).toBeGreaterThan(-1);
    expect(watch.indexOf('local-proof.mjs" "${PARGS[@]}"')).toBeLessThan(watch.indexOf('bash "$HERE/promote.sh" "$TAG" ${OVERRIDE'));
  });
});

describe('publish-draft.sh regression gate (IDX-1136)', { timeout: 20_000 }, () => {
  it('does not publish while release/regression is pending', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': 'pending' }));
    const r = run(d, ['0.1.42'], PUBLISH);
    expect(r.out).toContain('NOT PUBLISHED');
    expect(r.calls).not.toMatch(/PATCH/);
    expect(r.result).toMatch(/^NOT_READY/);
  });
  it('does not publish when release/regression failed', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': 'failure' }));
    const r = run(d, ['0.1.42'], PUBLISH);
    expect(r.out).toContain('NOT PUBLISHED');
    expect(r.code).toBe(1);
    expect(r.calls).not.toMatch(/PATCH/);
  });
  it('publishes when regression is success and the CI gate is green', () => {
    const d = setup(base({ 'repos_o_feed_releases_latest.after': 'v0.1.42' }));
    const r = run(d, ['0.1.42'], PUBLISH);
    expect(r.result).toBe('PROMOTED');
    expect(r.calls).toMatch(/-X PATCH repos\/o\/feed\/releases\/77/);
  });
  it('prints WAIVED and records a waiver status when --skip-regression is typed', () => {
    const d = setup(base({
      'repos_o_idx_commits_abc1234567890_statuses_per_page_100': 'pending',
      'repos_o_feed_releases_latest.after': 'v0.1.42',
    }));
    const r = run(d, ['0.1.42', '--skip-regression'], PUBLISH);
    expect(r.out).toContain('WAIVED');
    expect(r.result).toBe('PROMOTED');
    expect(r.calls).toMatch(/release\/regression-waiver/);
    expect(r.calls).toMatch(/-X PATCH repos\/o\/feed\/releases\/77/);
  });
});

describe('live suites switched off (IDX-1638)', { timeout: 20_000 }, () => {
  const OFF = { IDX_LIVE_SUITES_REQUIRED: '0' };
  it('promote.sh does not read or require release/regression', () => {
    for (const st of ['pending', 'failure', '']) {
      const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': st, 'repos_o_feed_releases_latest.after': 'v0.1.42' }));
      const r = run(d, ['0.1.42'], PROMOTE, OFF);
      expect(r.result).toBe('PROMOTED');
      expect(r.out).toContain('live suites are switched off (IDX-1638)');
      expect(r.calls).not.toMatch(/statuses/);
    }
  });
  it('promote.sh still needs the CI gate', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_check-runs_per_page_100': 'completed failure' }));
    expect(run(d, ['0.1.42'], PROMOTE, OFF).result).toMatch(/^REFUSED/);
  });
  it('publish-draft.sh publishes on a green gate with a failed regression status', () => {
    const d = setup(base({ 'repos_o_idx_commits_abc1234567890_statuses_per_page_100': 'failure', 'repos_o_feed_releases_latest.after': 'v0.1.42' }));
    const r = run(d, ['0.1.42'], PUBLISH, OFF);
    expect(r.result).toBe('PROMOTED');
    expect(r.out).toContain('live suites are switched off (IDX-1638)');
  });
});
