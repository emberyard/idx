// IDX-864 IDX-865 IDX-866 IDX-960 IDX-961: the release switches. Pure decisions plus a dry run. Nothing here tags, pushes, signs or uploads.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// IDX-1638: these tests check the live requirement itself, so the live switch is ON here; the off state is in live-switch.test.ts.
process.env.IDX_LIVE_SUITES_REQUIRED = '1';
const ROOT = join(import.meta.dirname, '..', '..', '..');
const policy = (await import(new URL('../../../scripts/release/parallel-policy.mjs', import.meta.url).href)) as any;
const phone = (await import(new URL('../../../scripts/release/phone-policy.mjs', import.meta.url).href)) as any;
const version = (await import(new URL('../../../scripts/release/phone-version.mjs', import.meta.url).href)) as any;
const workflow = readFileSync(join(ROOT, '.github/workflows-mac/release.yml'), 'utf8');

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

describe('IDX-960: the phone version is the release version', () => {
  it('stamps app.json and appInfo.ts and leaves everything else alone', () => {
    const aj = JSON.parse(version.stampAppJson(readFileSync(join(ROOT, 'apps/mobile/app.json'), 'utf8'), '9.8.7'));
    expect(aj.expo.version).toBe('9.8.7');
    expect(aj.expo.ios.bundleIdentifier).toBe(JSON.parse(readFileSync(join(ROOT, 'apps/mobile/app.json'), 'utf8')).expo.ios.bundleIdentifier);
    const ai = version.stampAppInfo(readFileSync(join(ROOT, 'apps/mobile/src/appInfo.ts'), 'utf8'), '9.8.7');
    expect(ai).toContain("export const APP_VERSION = '9.8.7';");
    expect(ai).toContain('APP_IDENTITY');
  });
  it('refuses a version that is not X.Y.Z or a file without the constant', () => {
    expect(() => version.stampAppJson('{"expo":{}}', 'v1.2')).toThrow();
    expect(() => version.stampAppJson('{"expo":{}}', '1.2.3\n')).toThrow();
    expect(() => version.stampAppInfo("export const OTHER = '1.0.0';", '1.2.3')).toThrow();
  });
  it('does not stamp app.json when appInfo.ts has no APP_VERSION', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-version-partial-'));
    for (const d of ['apps/mobile/src']) mkdirSync(join(dir, d), { recursive: true });
    const appJson = `${JSON.stringify({ expo: { version: '0.0.1', name: 'keep' } })}\n`;
    writeFileSync(join(dir, 'apps/mobile/app.json'), appJson);
    writeFileSync(join(dir, 'apps/mobile/src/appInfo.ts'), "export const OTHER = '0.0.1';\n");
    expect(() => version.stampCheckout(dir, '1.2.3')).toThrow(/APP_VERSION/);
    expect(readFileSync(join(dir, 'apps/mobile/app.json'), 'utf8')).toBe(appJson);
  });
  it('stampCheckout takes the release version from apps/desktop/package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-version-'));
    for (const d of ['apps/desktop', 'apps/mobile/src']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, 'apps/desktop/package.json'), JSON.stringify({ version: '4.5.6' }));
    writeFileSync(join(dir, 'apps/mobile/app.json'), JSON.stringify({ expo: { version: '0.0.1' } }));
    writeFileSync(join(dir, 'apps/mobile/src/appInfo.ts'), "export const APP_VERSION = '0.0.1';\n");
    expect(version.stampCheckout(dir)).toBe('4.5.6');
    expect(JSON.parse(readFileSync(join(dir, 'apps/mobile/app.json'), 'utf8')).expo.version).toBe('4.5.6');
    expect(readFileSync(join(dir, 'apps/mobile/src/appInfo.ts'), 'utf8')).toContain("'4.5.6'");
  });
  it('testflight.sh parses, uses the release version for the marketing version and keeps the timestamp build number', () => {
    const f = join(ROOT, 'apps/mobile/scripts/testflight.sh');
    expect(spawnSync('bash', ['-n', f]).status).toBe(0);
    const sh = readFileSync(f, 'utf8');
    expect(sh).toContain('MARKETING_VERSION="$MV"');
    expect(sh).toContain('CFBundleShortVersionString');
    expect(sh).toContain('BUILD="$(date +%y%m%d%H%M)"');
    expect(sh).toContain('phone-version.mjs');
  });
});

describe('IDX-961: the regression starts by itself after the tag', () => {
  it('starts in the parallel order and in the serial order, and the switch wins (IDX-1136)', () => {
    expect(policy.regressionStartDecision({}).start).toBe(true);
    const serial = policy.regressionStartDecision({ parallel: false });
    expect(serial.start).toBe(true);
    expect(serial.reason).toContain('release/regression');
    const off = policy.regressionStartDecision({ enabled: false });
    expect(off.start).toBe(false);
    expect(off.reason).toContain('by hand');
  });
  it('the start script parses, refuses bad input and starts nothing on --dry-run', () => {
    const f = 'scripts/release/regression-start.sh';
    expect(spawnSync('bash', ['-n', join(ROOT, f)]).status).toBe(0);
    expect(spawnSync('bash', [f, 'nope'], { cwd: ROOT }).status).toBe(2);
    const r = spawnSync('bash', [f, '1.2.3', 'a'.repeat(40), '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('would run in');
    expect(r.stdout).toContain('never --waive');
    expect(readFileSync(join(ROOT, f), 'utf8')).not.toMatch(/regression\.sh"?\s+"\$VERSION"\s+--waive/);
  });
  it('release.mjs wires the step after the tag and offers --no-regression', () => {
    const src = readFileSync(join(ROOT, 'scripts/release/release.mjs'), 'utf8');
    expect(src).toContain("'--no-regression'");
    expect(src).toContain('IDX_RELEASE_REGRESSION');
    expect(src.indexOf("step('8b'")).toBeGreaterThan(src.indexOf('step(8, '));
    expect(src.indexOf("step('8b'")).toBeLessThan(src.indexOf("step(9, 'watch')"));
    expect(src).not.toMatch(/regression-start\.sh[^\n]*--waive/);
    expect(dry2(['--no-regression'])).not.toContain('unknown option');
    expect(src).toContain("would ${reg.start ? '' : 'NOT '}start");
  });
});
