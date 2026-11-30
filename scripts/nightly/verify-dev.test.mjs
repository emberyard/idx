// IDX-1342 (security review 22 Nov, finding 9): the Nightly builds and signs only dev commits GitHub merged and signed for a trusted account.
//   node --test scripts/nightly/verify-dev.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GITHUB_COMMITTER, judge, parseRows, repoOf, verifyDevRange } from './verify-dev.mjs';

const good = (sha) => ({ sha, verified: true, committer: GITHUB_COMMITTER, login: 'rahul-only4values' });

describe('judge', () => {
  it('passes squash merges GitHub signed for a trusted account', () => {
    assert.equal(judge(['a1', 'b2'], [good('a1'), good('b2')]).ok, true);
  });
  it('refuses a direct push, a forged signature, another account, or a commit GitHub does not list', () => {
    assert.match(judge(['a1'], [{ ...good('a1'), committer: 'rahul@only4values.com' }]).why, /not merged by GitHub/);
    assert.match(judge(['a1'], [{ ...good('a1'), verified: false }]).why, /no signature GitHub verified/);
    assert.match(judge(['a1'], [{ ...good('a1'), login: 'someone-else' }]).why, /not a trusted account/);
    assert.match(judge(['a1', 'b2'], [good('a1')]).why, /does not list b2/);
    assert.equal(judge(['a1'], [{ ...good('a1'), login: 'helper' }], ['rahul-only4values', 'helper']).ok, true);
  });
});

describe('helpers', () => {
  it('reads the repo from either remote form, and the gh tsv', () => {
    assert.equal(repoOf('git@github.com:emberyard/idx.git'), 'emberyard/idx');
    assert.equal(repoOf('https://github.com/emberyard/idx'), 'emberyard/idx');
    assert.equal(repoOf('https://gitlab.com/x/y.git'), null);
    assert.deepEqual(parseRows('abc\ttrue\tnoreply@github.com\trahul-only4values\n'), [good('abc')]);
  });
});

describe('verifyDevRange on a real git history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-verify-dev-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 'T');
  g('config', 'commit.gpgsign', 'false');
  g('remote', 'add', 'origin', 'git@github.com:emberyard/idx.git');
  const commit = (n) => { writeFileSync(join(dir, 'f.txt'), n); g('add', 'f.txt'); g('commit', '-q', '-m', n); return g('rev-parse', 'HEAD'); };
  const built = commit('one');
  const c2 = commit('two');
  const c3 = commit('three');
  const tsv = (rows) => rows.map((r) => [r.sha, String(r.verified), r.committer, r.login].join('\t')).join('\n');

  it('asks GitHub about exactly the commits since the last build and passes when all are GitHub merges', () => {
    let asked = null;
    const v = verifyDevRange({ base: built, head: c3, git: g, gh: (...a) => { asked = a; return tsv([good(c2), good(c3)]); }, env: {} });
    assert.equal(v.ok, true);
    assert.ok(asked.join(' ').includes(`repos/emberyard/idx/compare/${built}...${c3}`));
  });

  it('refuses the build when one commit in the range was pushed straight to dev', () => {
    const v = verifyDevRange({ base: built, head: c3, git: g, gh: () => tsv([good(c2), { ...good(c3), committer: 't@example.com', verified: false }]), env: {} });
    assert.equal(v.ok, false);
    assert.match(v.why, new RegExp(c3.slice(0, 9)));
  });

  it('asks about a commit the compare answer left out (GitHub lists at most 250) instead of refusing', () => {
    const v = verifyDevRange({ base: built, head: c3, git: g, gh: (...a) => (a.join(' ').includes('/compare/') ? tsv([good(c3)]) : tsv([good(c2)])), env: {} });
    assert.equal(v.ok, true, v.why);
  });

  it('with no earlier build, checks the tip on its own', () => {
    let asked = null;
    const v = verifyDevRange({ base: null, head: c3, git: g, gh: (...a) => { asked = a; return tsv([good(c3)]); }, env: {} });
    assert.equal(v.ok, true);
    assert.ok(asked.join(' ').includes(`repos/emberyard/idx/commits/${c3}`));
  });

  it('a missing or failing gh never stops the Nightly (logged as unchecked); the owner can switch the check off on this Mac', () => {
    const v = verifyDevRange({ base: built, head: c3, git: g, gh: () => { throw new Error('spawnSync gh ENOENT'); }, env: {} });
    assert.equal(v.ok, true);
    assert.equal(v.unavailable, true);
    assert.equal(verifyDevRange({ base: built, head: c3, git: g, gh: () => { throw new Error('unused'); }, env: { IDX_NIGHTLY_SKIP_VERIFY: '1' } }).ok, true);
  });

  it('a GitHub merge commit vouches for the unsigned commits it brought in; only dev\'s own line is judged', () => {
    g('checkout', '-q', '-b', 'side', c3);
    const side = commit('side');
    g('checkout', '-q', '-');
    g('merge', '-q', '--no-ff', '-m', 'merge side', side);
    const merge = g('rev-parse', 'HEAD');
    const v = verifyDevRange({ base: c3, head: merge, git: g, gh: () => tsv([good(merge), { ...good(side), committer: 't@example.com', verified: false }]), env: {} });
    assert.equal(v.ok, true, v.why);
    const forged = verifyDevRange({ base: c3, head: merge, git: g, gh: () => tsv([{ ...good(merge), verified: false }, good(side)]), env: {} });
    assert.equal(forged.ok, false);
  });

  it('nothing new since the last build: nothing to ask', () => {
    const tip = g('rev-parse', 'HEAD');
    assert.equal(verifyDevRange({ base: tip, head: tip, git: g, gh: () => { throw new Error('must not ask'); }, env: {} }).ok, true);
  });
});

describe('update.mjs wiring', () => {
  it('checks the dev tip before it checks it out, builds or signs it', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'update.mjs'), 'utf8');
    const main = src.slice(src.indexOf('async function main()'));
    const check = main.indexOf('verifyDevRange(');
    assert.ok(check > 0, 'main() calls verifyDevRange');
    assert.ok(check < main.indexOf('await build(target)'), 'before the build');
    assert.match(main.slice(check, check + 400), /if \(!v\.ok\) \{ logLine\('refused'/);
  });
});
