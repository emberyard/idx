// IDX-544: the pure parts of scripts/release/release.mjs (version bump, README line, changelog NEXT rewrite, knownSchemas row) and its dry run.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CHANGELOG, changelogProblems, entryFromFragments, nextPatchVersion, presentChangelog } from '../src/changelog.js';
import { CHANGELOG_LIMITS } from '../src/config.js';

// IDX-1638: these tests check the live requirement itself, so the live switch is ON here; the off state is in live-switch.test.ts.
process.env.IDX_LIVE_SUITES_REQUIRED = '1';
const ROOT = new URL('../../../', import.meta.url).pathname;
const lib = (await import(new URL('../../../scripts/release/release.mjs', import.meta.url).href)) as any;
const policy = (await import(new URL('../../../scripts/release/parallel-policy.mjs', import.meta.url).href)) as any;

describe('release.mjs pure parts (IDX-544)', () => {
  it('compares versions numerically, not as text', () => {
    expect(lib.compareVersions('0.1.60', '0.1.59')).toBeGreaterThan(0);
    expect(lib.compareVersions('0.1.9', '0.1.10')).toBeLessThan(0);
    expect(lib.compareVersions('0.2.0', '0.1.99')).toBeGreaterThan(0);
    expect(lib.compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(lib.compareVersions('1.2', '1.2.3')).toBeLessThan(0);
    expect(lib.compareVersions('1.2.3', '1.2')).toBeGreaterThan(0);
    expect(lib.compareVersions('1.2', '1.2.0')).toBe(0);
    expect(Number.isNaN(lib.compareVersions('1.2.0', '1.2.3-beta'))).toBe(true);
    expect(lib.releaseIsNewer('1.2.4', '1.2.3')).toBe(true);
    expect(lib.releaseIsNewer('1.2.0', '1.2.3-beta')).toBe(false);
    expect(lib.releaseIsNewer('1.2.3', '1.2.3')).toBe(false);
    expect(lib.isReleaseVersion('1.2.3')).toBe(true);
    expect(lib.isReleaseVersion('1.2.3\n')).toBe(false);
  });

  it('bumps only the package version and keeps every other byte', () => {
    const t = '{\n  "name": "@idx/host",\n  "version": "0.1.59",\n  "dependencies": { "x": "0.1.59" }\n}\n';
    expect(lib.bumpPackageJson(t, '0.1.59', '0.1.60')).toBe(t.replace('"version": "0.1.59"', '"version": "0.1.60"'));
    expect(() => lib.bumpPackageJson(t, '0.1.58', '0.1.60')).toThrow(/expected 0.1.58/);
    expect(() => lib.bumpPackageJson('{}', '0.1.59', '0.1.60')).toThrow(/no "version"/);
  });

  it('bumps the README header line and nothing else', () => {
    const t = 'x v0.1.59 in prose\n&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v0.1.59&nbsp;·&nbsp;private beta\n';
    expect(lib.bumpReadme(t, '0.1.59', '0.1.60')).toBe('x v0.1.59 in prose\n&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v0.1.60&nbsp;·&nbsp;private beta\n');
    expect(() => lib.bumpReadme(t, '0.1.58', '0.1.60')).toThrow(/expected v0.1.58/);
    expect(() => lib.bumpReadme('nothing', '0.1.59', '0.1.60')).toThrow(/no header line/);
  });

  const log = (next: string) => `export const CHANGELOG = [\n${next}  {\n    version: '0.1.59', date: '2026-10-31',\n    headlines: ['old'],\n  },\n];\n`;
  const nextEntry = "  // NEXT (not yet released)\n  {\n    version: '0.1.60', date: '2026-11-07',\n    headlines: ['new thing'],\n    new: ['a'],\n  },\n";

  it('turns the NEXT entry into the release: version, date, marker gone, rest untouched', () => {
    const out = lib.rewriteChangelogNext(log(nextEntry), '0.1.60', '2026-11-08');
    expect(out).not.toMatch(/NEXT/);
    expect(out).toContain("    version: '0.1.60', date: '2026-11-08',\n    headlines: ['new thing'],\n    new: ['a'],");
    expect(out).toContain("version: '0.1.59', date: '2026-10-31'");
    expect(out.split('\n')).toHaveLength(log(nextEntry).split('\n').length - 1);
  });

  it('folds fragments into the version entry and names the files the release commit deletes', () => {
    const fragments = [
      { key: 'IDX-9', fragment: { headline: 'Ninth', new: ['from nine'] } },
      { key: 'IDX-8', fragment: { headline: 'Eighth', fixed: ['from eight'] } },
    ];
    const { text, delete: gone } = lib.releaseChangelog(log(nextEntry), '0.1.60', '2026-11-08', fragments);
    expect(text).not.toMatch(/NEXT/);
    expect(text).toContain("version: '0.1.60', date: '2026-11-08'");
    expect(text).toContain("headlines: [\n      'new thing',\n      'Eighth',\n    ]");
    expect(text).toContain("'Ninth'");
    expect(text).toContain("'from nine'");
    expect(text).toContain("'from eight'");
    expect(text).toContain("version: '0.1.59', date: '2026-10-31'");
    expect(gone).toEqual(['packages/protocol/changelog.d/IDX-9.json', 'packages/protocol/changelog.d/IDX-8.json']);
  });

  it('builds the version entry from fragments when the file has no NEXT marker', () => {
    const fragments = [
      { key: 'IDX-20', fragment: { headline: 'Later', new: ['from later'] } },
      { key: 'IDX-3', fragment: { headline: 'Earlier', fixed: ['patched'] } },
    ];
    const out = lib.rewriteChangelogNext(log(''), '0.1.63', '2026-11-02', fragments);
    expect(out).not.toMatch(/NEXT/);
    expect(out).toContain("version: '0.1.63', date: '2026-11-02'");
    expect(out).toContain("headlines: [\n      'Earlier',\n      'Later',\n    ]");
    expect(out).toContain("'from later'");
    expect(out).toContain("'patched'");
    expect(out.indexOf("'0.1.63'")).toBeLessThan(out.indexOf("'0.1.59'"));
    expect(lib.releaseChangelog(log(''), '0.1.63', '2026-11-02', fragments).delete).toEqual([
      'packages/protocol/changelog.d/IDX-20.json',
      'packages/protocol/changelog.d/IDX-3.json',
    ]);
    const real = readFileSync(`${ROOT}packages/protocol/src/changelog.ts`, 'utf8');
    const top = /version: '(\d+\.\d+\.\d+)'/.exec(real)![1]!;
    const [maj, min, pat] = top.split('.').map(Number) as [number, number, number];
    const next = `${maj}.${min}.${pat + 1}`; // the real changelog already holds the release that just shipped
    expect(real).not.toMatch(/\/\/ NEXT \(not yet released\)/);
    const onFile = lib.rewriteChangelogNext(real, next, '2026-11-02', fragments);
    expect(onFile.indexOf(`version: '${next}'`)).toBeLessThan(onFile.indexOf(`version: '${top}'`));
    expect(onFile).toContain("'Earlier'");
    expect(onFile).toContain(`version: '${top}'`);
    // The new entry goes right after `= [` of the array literal; the type annotation `readonly ChangelogEntry[]` stays intact (IDX-769 bug: it was cut at the `[` of the type).
    expect(onFile).toContain(`export const CHANGELOG: readonly ChangelogEntry[] = [\n  {\n    version: '${next}'`);
    expect(onFile.match(/^export const CHANGELOG\b/gm)).toHaveLength(1);
  });

  const bare = `export const CHANGELOG = [\n  {\n    version: '0.1.59', date: '2026-10-31',\n    headlines: ['old'],\n  },\n];\n`;

  it('IDX-752: a folded entry keeps behind lines and strips the mark', () => {
    const fragments = [
      { key: 'IDX-1', fragment: { new: ['People see this.'], behind: ['Array form stays.'] } },
      { key: 'IDX-2', fragment: { improved: ['[behind] Mark form stays.', 'Also seen.'] } },
    ];
    const out = lib.rewriteChangelogNext(bare, '0.1.68', '2026-11-02', fragments);
    expect(out).toContain("behind: [\n      'Array form stays.',\n      'Mark form stays.',\n    ],");
    expect(out).not.toContain('[behind]');
    expect(out).toContain("'People see this.'");
    expect(out).toContain("'Also seen.'");
    const frozen = firstWrittenEntry(out);
    expect(frozen.behind).toEqual(['Array form stays.', 'Mark form stays.']);
    expect(frozen.new).toBeUndefined();
    expect(frozen.improved).toEqual(['Also seen.']);
  });

  it('a behind-only fragment freezes an empty headline list and stays a valid release', () => {
    const fragments = [{ key: 'IDX-1', fragment: { behind: ['Only the runner changed.'] } }];
    const out = lib.rewriteChangelogNext(bare, '0.1.70', '2026-11-13', fragments);
    expect(out).toContain('headlines: [],');
    expect(out).toContain("'Only the runner changed.'");
    const frozen = firstWrittenEntry(out);
    const runtime = entryFromFragments(fragments, '0.1.70', '2026-11-13');
    expect(changelogProblems([runtime])).toEqual([]);
    expect(frozen.headlines).toEqual([]);
    expect(frozen.headlines).toEqual(runtime.headlines);
    expect(frozen.behind).toEqual(runtime.behind);
    expect(frozen.new).toEqual(runtime.new);
  });

  it('IDX-752: fragments without behind keep the previous entry bytes', () => {
    const fragments = [
      { key: 'IDX-3', fragment: { headline: 'Earlier', fixed: ['patched'] } },
    ];
    const out = lib.rewriteChangelogNext(bare, '0.1.63', '2026-11-02', fragments);
    expect(out).toBe(`export const CHANGELOG = [\n  {\n    version: '0.1.63', date: '2026-11-02',\n    headlines: [\n      'Earlier',\n    ],\n    fixed: [\n      'patched',\n    ],\n  },\n  {\n    version: '0.1.59', date: '2026-10-31',\n    headlines: ['old'],\n  },\n];\n`);
    expect(out).not.toContain('behind:');
  });

  it('IDX-752: folding the current fragments freezes the same visible and behind lines as the runtime next entry', async () => {
    const src = `${ROOT}packages/protocol/src/changelog.ts`;
    const dir = mkdtempSync(join(tmpdir(), 'idx-752-'));
    const copy = join(dir, 'changelog.ts');
    try {
      copyFileSync(src, copy);
      const { readFragments } = await import(new URL('../../../scripts/changelog-fragments.mjs', import.meta.url).href) as { readFragments: (dir: string) => { key: string; fragment: { headline?: string; new?: string[]; improved?: string[]; fixed?: string[]; removed?: string[]; behind?: string[]; switches?: string[] } }[] };
      const real = readFragments(`${ROOT}packages/protocol/changelog.d`);
      // On a release PR the fragments are already folded away, so there is nothing real to fold: use a fixed set that
      // has a visible line and a behind line in both forms. On a normal PR the real fragments are folded as well.
      const fixture = [{ key: 'IDX-0', fragment: { headline: 'A visible headline', new: ['A visible line'], improved: ['[behind] A marked internal line'], behind: ['An internal line'] } }];
      const fragments = real.length > 0 && real.some((f) => (f.fragment.behind?.length ?? 0) > 0 || Object.values(f.fragment).some((v) => Array.isArray(v) && v.some((l) => typeof l === 'string' && l.startsWith('[behind] ')))) ? real : [...real, ...fixture];
      const version = nextPatchVersion(CHANGELOG[0]!.version);
      const date = '2026-11-02';
      const runtime = presentChangelog(CHANGELOG, fragments, { hasNext: false, version, date, maxHeadlines: CHANGELOG_LIMITS.maxHeadlines })[0]!;
      const folded = lib.rewriteChangelogNext(readFileSync(copy, 'utf8'), version, date, fragments);
      writeFileSync(copy, folded);
      const frozen = firstWrittenEntry(readFileSync(copy, 'utf8'));
      expect(frozen.headlines).toEqual(runtime.headlines);
      expect(frozen.new).toEqual(runtime.new);
      expect(frozen.improved).toEqual(runtime.improved);
      expect(frozen.fixed).toEqual(runtime.fixed);
      expect(frozen.removed).toEqual(runtime.removed);
      expect(frozen.behind).toEqual(runtime.behind);
      expect(frozen.behind?.length).toBeGreaterThan(0);
      expect(frozen.behind?.join('\n')).not.toContain('[behind]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('no NEXT marker and no fragments still releases: one behind-the-scenes line', () => {
    const out = lib.rewriteChangelogNext(log(''), '0.1.60', '2026-11-08');
    expect(out).toContain("version: '0.1.60', date: '2026-11-08'");
    expect(out).toContain("'Internal changes only.'");
    expect(out.indexOf("'0.1.60'")).toBeLessThan(out.indexOf("'0.1.59'"));
    expect(lib.releaseChangelog(log(''), '0.1.60', '2026-11-08', []).delete).toEqual([]);
  });

  it('refuses a changelog it cannot rewrite safely', () => {
    expect(() => lib.rewriteChangelogNext(log(nextEntry + nextEntry), '0.1.60', '2026-11-08')).toThrow(/more than one/);
    expect(() => lib.rewriteChangelogNext(log(nextEntry), '0.1.59', '2026-11-08')).toThrow(/already has an entry/);
    expect(() => lib.rewriteChangelogNext(log("  // NEXT (not yet released)\n  { version: '0.1.60' },\n"), '0.1.60', '2026-11-08')).toThrow(/"\{" line/);
    expect(() => lib.rewriteChangelogNext(log(nextEntry), '0.1.60', '8 Nov')).toThrow(/bad date/);
    expect(() => lib.rewriteChangelogNext(log(nextEntry), '1.2.3\n', '2026-11-08')).toThrow(/bad version/);
  });

  const cfg = "  knownSchemas: {\n    '0.1.50': 28, '0.1.55': 28,\n    '0.1.56': 30, '0.1.58': 38,\n  } as Readonly<Record<string, number>>,\n";
  it('adds the previous release to ROLLBACK.knownSchemas once, on the last row', () => {
    const out = lib.addKnownSchema(cfg, '0.1.59', 40);
    expect(out).toBe(cfg.replace("'0.1.58': 38,", "'0.1.58': 38, '0.1.59': 40,"));
    expect(lib.addKnownSchema(out, '0.1.59', 40)).toBe(out);
    expect(() => lib.addKnownSchema(out, '0.1.59', 41)).toThrow(/already says/);
    expect(() => lib.addKnownSchema('nothing', '0.1.59', 40)).toThrow(/not found/);
    const commented = "  knownSchemas: {\n    // note }\n    '0.1.58': 38,\n  } as const,\n";
    const kept = lib.addKnownSchema(commented, '0.1.59', 40);
    expect(kept).toContain('// note }');
    expect(kept).toContain("'0.1.58': 38, '0.1.59': 40,");
    expect(kept).toContain('} as const');
  });

  it('works on the real files: every bumped package.json is at the root version, README and config rewrite', () => {
    const read = (f: string) => readFileSync(`${ROOT}${f}`, 'utf8');
    const v = JSON.parse(read('package.json')).version;
    expect(lib.RELEASE.bumped).toHaveLength(13);
    for (const f of lib.RELEASE.bumped) expect(lib.bumpPackageJson(read(f), v, '9.9.9')).toContain('"version": "9.9.9"');
    expect(lib.bumpReadme(read('README.md'), v, '9.9.9')).toContain('v9.9.9');
    expect(lib.addKnownSchema(read('packages/protocol/src/config.ts'), '9.9.8', 1)).toContain("'9.9.8': 1,");
  });

  it('names the branch, title and tag with the ticket key', () => {
    expect(lib.names('0.1.60', 'IDX-544')).toEqual({ branch: 'feat/IDX-544-release-v0.1.60', title: 'IDX-544 Release v0.1.60: version bump', tag: 'v0.1.60' });
    expect(lib.RELEASE.requiredChecks).toEqual(['gate', 'ticket-key']); // IDX-844: check and renderer-test are skipped on the fast lane; gate needs them
  });

  it('usage errors exit 2 and never touch git', () => {
    const run = (args: string[]) => spawnSync('node', ['scripts/release/release.mjs', ...args], { cwd: ROOT, encoding: 'utf8' });
    expect(run([]).status).toBe(2);
    expect(run(['0.1.60']).status).toBe(2);
    expect(run(['banana', '--ticket', 'IDX-1']).status).toBe(2);
    expect(run(['0.1.60', '--ticket', 'nope']).status).toBe(2);
    const help = run(['--help']);
    expect(help.status).toBe(0);
    expect(help.stderr).toContain('--local-tests');
    expect(help.stderr).toContain('--serial');
  });
});

function firstWrittenEntry(text: string): { headlines?: string[]; new?: string[]; improved?: string[]; fixed?: string[]; removed?: string[]; behind?: string[]; switches?: string[] } {
  const marker = text.match(/^export const CHANGELOG\b[^=\n]*=\s*\[/m);
  if (!marker || marker.index === undefined) throw new Error('changelog array not found');
  const open = text.indexOf('{', marker.index + marker[0].length);
  let depth = 0;
  let quote = '';
  let esc = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return runInNewContext(`(${text.slice(open, i + 1)})`);
    }
  }
  throw new Error('entry is not closed');
}

describe('release flags (IDX-771)', () => {
  it('keeps local typecheck, test and build off unless --local-tests, and --skip-gate forces them off', () => {
    const names = (opts: { localTests?: boolean; skipGate?: boolean }) => policy.localCheckCommands(opts).map(([c, a]: [string, string[]]) => [c, a[0]].join(' '));
    expect(names({})).toEqual([
      'node scripts/check-readme-version.mjs',
      'node scripts/check-rollback-schemas.mjs',
      'node scripts/release-notes.ts',
      'node scripts/compat/snapshot.mjs',
    ]);
    expect(names({ localTests: true })).toContain('pnpm test');
    expect(names({ localTests: true, skipGate: true })).not.toContain('pnpm test');
  });

  it('promotes only when the post-merge gate verdict is green', () => {
    expect(policy.mayPromote('green')).toBe(true);
    expect(policy.mayPromote(policy.gateVerdict('completed success'))).toBe(true);
    for (const line of ['completed failure', 'completed cancelled', 'in_progress ', '', 'queued ']) {
      expect(policy.mayPromote(policy.gateVerdict(line)), line).toBe(false);
    }
    expect(policy.mayPromote('pending')).toBe(false);
    expect(policy.mayPromote('red')).toBe(false);
  });

  it('IDX-1136: pending or failed regression must not publish; success plus a green gate does; the skip flag waives', () => {
    const d = (gate: string, regression: string, skipRegression = false) => policy.publishDecision({ gate, regression, skipRegression });
    expect(d('green', 'pending').publish).toBe(false);
    expect(d('green', 'pending').reason).toContain('NOT PUBLISHED');
    expect(d('green', 'missing').publish).toBe(false);
    expect(d('green', 'failure').publish).toBe(false);
    expect(d('green', 'error').kind).toBe('refused');
    expect(d('pending', 'success').publish).toBe(false);
    expect(d('red', 'success').publish).toBe(false);
    const ok = d('green', 'success');
    expect(ok.publish).toBe(true);
    expect(ok.kind).toBe('promote');
    const waived = d('green', 'pending', true);
    expect(waived.publish).toBe(true);
    expect(waived.kind).toBe('waived');
    expect(waived.reason).toContain('WAIVED');
    expect(d('red', 'pending', true).publish).toBe(false);
    const cli = spawnSync('node', ['scripts/release/parallel-policy.mjs', 'may-publish', 'green', 'pending'], { cwd: ROOT, encoding: 'utf8' });
    expect(cli.status).not.toBe(0);
    expect(cli.stdout).toContain('NOT PUBLISHED');
    const waive = spawnSync('node', ['scripts/release/parallel-policy.mjs', 'may-publish', 'green', 'failure', '--skip-regression'], { cwd: ROOT, encoding: 'utf8' });
    expect(waive.status).toBe(0);
    expect(waive.stdout).toContain('WAIVED');
    const watch = readFileSync(`${ROOT}scripts/release/release-watch.sh`, 'utf8');
    const yml = readFileSync(`${ROOT}.github/workflows-mac/release.yml`, 'utf8');
    expect(watch).toContain('NOT PUBLISHED');
    expect(watch).toContain('--skip-regression');
    expect(watch).toContain('WAIVED');
    expect(watch).not.toContain("regression is the agent's job");
    expect(watch.indexOf('NOT PUBLISHED')).toBeLessThan(watch.indexOf('publish-draft.sh'));
    expect(yml).toContain('NOT PUBLISHED. release/regression');
    expect(yml.indexOf('"$REG" != "success"')).toBeLessThan(yml.indexOf('draft=false'));
    const no = spawnSync('node', ['scripts/release/parallel-policy.mjs', 'may-promote', 'red'], { cwd: ROOT, encoding: 'utf8' });
    expect(no.status).toBe(1);
    expect(no.stdout.trim()).toBe('no');
    const yes = spawnSync('node', ['scripts/release/parallel-policy.mjs', 'may-promote', 'green'], { cwd: ROOT, encoding: 'utf8' });
    expect(yes.status).toBe(0);
    expect(yes.stdout.trim()).toBe('yes');
  });

  it('dry-run prints both timelines and does not run the local suite', () => {
    const lines = policy.formatTimelines();
    expect(lines).toContain('timeline --serial:');
    expect(lines).toContain('timeline --parallel:');
    expect(lines.indexOf('timeline --serial:')).toBeLessThan(lines.indexOf('release/regression is success'));
    const [maj, min, pat] = (JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8')).version as string).split('.').map(Number) as [number, number, number];
    const next = `${maj}.${min}.${pat + 1}`; // newer than the package.json of whatever release just shipped
    const r = spawnSync('node', ['scripts/release/release.mjs', next, '--ticket', 'IDX-771', '--dry-run', '--parallel'], { cwd: ROOT, encoding: 'utf8' });
    const out = `${r.stdout}\n${r.stderr}`;
    expect(out).toContain('timeline --serial:');
    expect(out).toContain('timeline --parallel:');
    expect(out).toContain('release/regression is success');
    expect(out).toContain('tag immediately');
    expect(out).toContain('skipping local pnpm typecheck, pnpm test and pnpm build');
    expect(out).toContain(`scripts/release/release-watch.sh ${next} --parallel`);
    expect(out).not.toContain('pnpm test\n');
  });
});

describe('release.mjs phase times and check verdict (IDX-845, IDX-844)', () => {
  it('times each phase in whole seconds, in order, and closes the open one', () => {
    let t = 1_000_000;
    const timer = lib.createPhaseTimer(() => t);
    timer.start('checks-wait'); t += 412_400;
    timer.start('merge'); t += 3_000;
    timer.start('tag'); t += 61_000;
    timer.start('build'); t += 3_725_000;
    timer.end();
    timer.end(); // closing twice adds nothing
    expect(timer.list()).toEqual([
      { name: 'checks-wait', seconds: 412 }, { name: 'merge', seconds: 3 }, { name: 'tag', seconds: 61 }, { name: 'build', seconds: 3725 },
    ]);
  });

  it('prints one machine-readable line per phase for the time ledger', () => {
    expect(lib.formatPhaseTimes([{ name: 'checks-wait', seconds: 412 }, { name: 'merge', seconds: 3 }, { name: 'build', seconds: 3725 }])).toEqual([
      'phase-time checks-wait 412s (6m52s)', 'phase-time merge 3s (0m03s)', 'phase-time build 3725s (62m05s)',
    ]);
    expect(lib.formatPhaseTimes([])).toEqual(['phase-time none (no phase finished)']);
  });

  it('only gate and ticket-key are named; a skipped check is fine, any failed or cancelled check stops the release', () => {
    expect(lib.RELEASE.requiredChecks).toEqual(['gate', 'ticket-key']);
    const fast = [
      { name: 'check', bucket: 'skipping' }, { name: 'renderer-test (1)', bucket: 'skipping' }, { name: 'release-bump-fast', bucket: 'pass' },
      { name: 'gate', bucket: 'pass' }, { name: 'ticket-key', bucket: 'pass' },
    ];
    expect(lib.checkVerdict(fast)).toEqual({ failed: [], waiting: [] });
    expect(lib.checkVerdict([{ name: 'gate', bucket: 'pending' }, { name: 'ticket-key', bucket: 'pass' }])).toEqual({ failed: [], waiting: ['gate'] });
    expect(lib.checkVerdict([{ name: 'ticket-key', bucket: 'pass' }])).toEqual({ failed: [], waiting: ['gate'] });
    expect(lib.checkVerdict([...fast.slice(0, 2), { name: 'release-bump-fast', bucket: 'fail' }, { name: 'gate', bucket: 'pending' }, { name: 'ticket-key', bucket: 'pass' }]).failed).toEqual(['release-bump-fast']);
    expect(lib.checkVerdict([{ name: 'gate', bucket: 'cancel' }, { name: 'ticket-key', bucket: 'pass' }]).failed).toEqual(['gate']);
  });

  it('the PR body names the checks that are actually waited for', () => {
    const body = lib.prBody({ version: '0.1.73', previous: '0.1.72', schema: 49, ticket: 'IDX-9' });
    expect(body).toContain('gate and ticket-key');
    expect(body).not.toContain('renderer-test 1-4');
  });
});

describe('release.mjs merge step (IDX-921)', () => {
  const run = (mergeFails: boolean, view: string | null) => {
    const calls: string[][] = [];
    const sh = (_c: string, a: string[]) => {
      calls.push(a);
      if (a[1] === 'merge' && mergeFails) throw new Error('GraphQL: Reference does not exist (HTTP 404) deleteBranch');
      if (a[1] === 'view') { if (view === null) throw new Error('gh failed'); return view; }
      return '';
    };
    return { calls, sh };
  };
  it('goes on when the merge call errors on the branch delete but the PR is merged', () => {
    const { sh, calls } = run(true, '{"state":"MERGED","mergedAt":"2026-11-04T07:20:00Z"}');
    expect(() => lib.mergePr('734', sh)).not.toThrow();
    expect(calls.map((a) => a[1])).toEqual(['merge', 'view']);
  });
  it('still throws the merge error when the PR is not merged or its state is unreadable', () => {
    expect(() => lib.mergePr('734', run(true, '{"state":"OPEN","mergedAt":null}').sh)).toThrow(/404/);
    expect(() => lib.mergePr('734', run(true, null).sh)).toThrow(/404/);
  });
  it('does not read the PR state when the merge call succeeds', () => {
    const { sh, calls } = run(false, null);
    lib.mergePr('734', sh);
    expect(calls).toHaveLength(1);
  });
});

describe('release.mjs merges the commit the checks passed on (IDX-992)', () => {
  const sha = 'a'.repeat(40);
  const shOf = (mergeError: string | null) => {
    const calls: string[][] = [];
    const sh = (_c: string, a: string[]) => {
      calls.push(a);
      if (a[1] === 'merge' && mergeError) throw new Error(mergeError);
      return '';
    };
    return { calls, sh };
  };

  it('passes --match-head-commit with the SHA the checks were verified on', () => {
    const { sh, calls } = shOf(null);
    expect(lib.mergePr('734', sh, sha)).toBe('merged');
    expect(calls[0]).toEqual(['pr', 'merge', '734', '--repo', 'emberyard/idx', '--squash', '--delete-branch', '--match-head-commit', sha]);
  });

  it('asks to re-poll when the head no longer matches, and does not read the PR as merged', () => {
    const moved = shOf('GraphQL: Head branch was modified. Review and try the merge again. (HTTP 422)');
    expect(lib.mergePr('734', moved.sh, sha)).toBe('mismatch');
    expect(moved.calls.map((a) => a[1])).toEqual(['merge']);
    const named = shOf('the head commit does not match --match-head-commit');
    expect(lib.mergePr('734', named.sh, sha)).toBe('mismatch');
  });

  it('still stops when the merge fails for a reason other than a moved head', () => {
    expect(() => lib.mergePr('734', shOf('GraphQL: Reference does not exist (HTTP 404) deleteBranch').sh, sha)).toThrow(/404/);
  });

  it('treats checks as verified only when they passed on one unchanged commit', () => {
    const pass = { failed: [] as string[], waiting: [] as string[] };
    expect(lib.pollDecision({ before: sha, after: sha, verdict: pass })).toEqual({ action: 'ready', sha });
    expect(lib.pollDecision({ before: sha, after: 'b'.repeat(40), verdict: pass })).toEqual({ action: 'wait', reason: 'head-moved' });
    expect(lib.pollDecision({ before: sha, after: sha, verdict: { failed: [], waiting: ['gate'] } })).toEqual({ action: 'wait' });
    expect(lib.pollDecision({ before: sha, after: sha, verdict: { failed: ['gate'], waiting: [] } })).toEqual({ action: 'fail' });
    expect(lib.pollDecision({ before: 'short', after: 'short', verdict: pass })).toEqual({ action: 'wait', reason: 'head-moved' });
  });
});
