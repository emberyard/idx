// IDX-864 IDX-865 IDX-866: the release switches. Pure decisions plus a dry run. Nothing here tags, pushes, signs or uploads.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const policy = (await import(new URL('../../../scripts/release/parallel-policy.mjs', import.meta.url).href)) as any;
const phone = (await import(new URL('../../../scripts/release/phone-policy.mjs', import.meta.url).href)) as any;
const workflow = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8');

describe('IDX-864: signing does not wait for the gate', () => {
  it('Tests step comes after notarizing and before the upload', () => {
    const at = (name: string) => workflow.indexOf(`- name: ${name}`);
    const tests = at('Tests (skipped when CI gate is already green on this commit)');
    expect(tests).toBeGreaterThan(-1);
    expect(tests).toBeGreaterThan(at('Package, sign and notarize the app'));
    expect(tests).toBeGreaterThan(at('Notarize + staple the DMG'));
    expect(tests).toBeLessThan(at('Upload assets'));
    expect(at('Typecheck and build')).toBeLessThan(at('Package, sign and notarize the app'));
  });
  it('only one Tests step exists and it is not for dry runs', () => {
    expect(workflow.match(/- name: Tests \(/g)).toHaveLength(1);
    const block = workflow.slice(workflow.indexOf('- name: Tests ('), workflow.indexOf('- name: Tests (') + 400);
    expect(block).toContain("if: github.event_name != 'workflow_dispatch'");
  });
});

describe('IDX-865: parallel is the default', () => {
  it('is parallel unless --serial or IDX_RELEASE_SERIAL', () => {
    expect(policy.resolveParallel()).toBe(true);
    expect(policy.resolveParallel({ env: {} })).toBe(true);
    expect(policy.resolveParallel({ serial: true })).toBe(false);
    expect(policy.resolveParallel({ env: { IDX_RELEASE_SERIAL: '1' } })).toBe(false);
    expect(policy.resolveParallel({ env: { IDX_RELEASE_SERIAL: 'true' } })).toBe(false);
    expect(policy.resolveParallel({ env: { IDX_RELEASE_SERIAL: '0' } })).toBe(true);
  });
  it('publishing still needs a green gate', () => {
    expect(policy.mayPromote('pending')).toBe(false);
    expect(policy.mayPromote('red')).toBe(false);
    expect(policy.mayPromote('green')).toBe(true);
  });
  const dry = (extra: string[], env: Record<string, string> = {}) => {
    const v = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
    const [a, b, c] = v.split('.').map(Number);
    const r = spawnSync('node', ['scripts/release/release.mjs', `${a}.${b}.${(c ?? 0) + 1}`, '--ticket', 'IDX-865', '--dry-run', ...extra], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
    return `${r.stdout}\n${r.stderr}`;
  };
  it('dry run with no flag tags immediately and watches with --parallel', () => {
    const out = dry([]);
    expect(out).toContain('tag immediately');
    expect(out).toContain('release-watch.sh');
    expect(out).toMatch(/release-watch\.sh \S+ --parallel/);
  });
  it('--serial and the env switch restore the old order', () => {
    for (const out of [dry(['--serial']), dry([], { IDX_RELEASE_SERIAL: '1' })]) {
      expect(out).toContain('--serial: wait for the post-merge gate, then tag');
      expect(out).not.toMatch(/release-watch\.sh \S+ --parallel/);
    }
  });
});

describe('IDX-866: phone build decision', () => {
  it('starts only when phone code changed', () => {
    expect(phone.phoneBuildDecision({ files: ['apps/mobile/src/App.tsx'] }).start).toBe(true);
    expect(phone.phoneBuildDecision({ files: ['packages/phone-core/src/x.ts'] }).start).toBe(true);
    expect(phone.phoneBuildDecision({ files: ['packages/tokens/src/colors.ts', 'README.md'] }).start).toBe(true);
    expect(phone.phoneBuildDecision({ files: ['apps/desktop/src/main.ts', 'docs/x.md', 'apps/phone/src/a.ts'] }).start).toBe(false);
    expect(phone.phoneBuildDecision({ files: [] }).start).toBe(false);
  });
  it('the version bump alone is not a phone change', () => {
    const bump = ['package.json', 'apps/desktop/package.json', 'packages/tokens/package.json', 'apps/mobile/package.json', 'README.md'];
    expect(phone.phoneBuildDecision({ files: bump }).start).toBe(false);
  });
  it('the switch wins', () => {
    const d = phone.phoneBuildDecision({ enabled: false, files: ['apps/mobile/src/App.tsx'] });
    expect(d.start).toBe(false);
    expect(d.reason).toContain('switched off');
  });
  it('the build script parses, refuses a bad sha and never uploads on --dry-run', () => {
    expect(spawnSync('bash', ['-n', join(ROOT, 'scripts/release/phone-build.sh')]).status).toBe(0);
    expect(spawnSync('bash', ['scripts/release/phone-build.sh', 'nope'], { cwd: ROOT }).status).toBe(2);
    const r = spawnSync('bash', ['scripts/release/phone-build.sh', 'a'.repeat(40), '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('would run in');
  });
  it('--no-phone is accepted by the release command', () => {
    const out = dry2(['--no-phone']);
    expect(out).not.toContain('unknown option');
  });
});

function dry2(extra: string[]) {
  const v = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
  const [a, b, c] = v.split('.').map(Number);
  const r = spawnSync('node', ['scripts/release/release.mjs', `${a}.${b}.${(c ?? 0) + 1}`, '--ticket', 'IDX-866', '--dry-run', ...extra], { cwd: ROOT, encoding: 'utf8' });
  return `${r.stdout}\n${r.stderr}`;
}
