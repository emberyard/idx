// IDX-1638: the live UI suites are switched off behind ONE switch (scripts/live-switch.mjs). These tests check the OFF state of every script that used to
// require or start a live suite. The ON state (the old requirement) is tested in release-scripts, release-script, release-switches and release-local-proof.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const sw = (await import(new URL('../../../scripts/live-switch.mjs', import.meta.url).href)) as any;
const policy = (await import(new URL('../../../scripts/release/parallel-policy.mjs', import.meta.url).href)) as any;
const LINE = 'live suites are switched off (IDX-1638)';
const OFF = { ...process.env, IDX_LIVE_SUITES_REQUIRED: '0' };
const sp = (cmd: string, args: string[], env = OFF) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env, timeout: 30_000 });

describe('the live switch (IDX-1638)', () => {
  it('ships off, and the env override wins in both directions', () => {
    expect(sw.LIVE_SUITES_REQUIRED).toBe(false);
    expect(sw.LIVE_OFF_LINE).toBe(LINE);
    expect(sw.liveSuitesRequired({})).toBe(false);
    expect(sw.liveSuitesRequired({ IDX_LIVE_SUITES_REQUIRED: '1' })).toBe(true);
    expect(sw.liveSuitesRequired({ IDX_LIVE_SUITES_REQUIRED: '0' }, true)).toBe(false);
    expect(sw.liveSuitesRequired({}, true)).toBe(true);
  });
  it('the shell reads it through node', () => {
    expect(sp('node', ['scripts/live-switch.mjs'], { ...process.env, IDX_LIVE_SUITES_REQUIRED: '' }).stdout.trim()).toBe('false');
    expect(sp('node', ['scripts/live-switch.mjs'], { ...process.env, IDX_LIVE_SUITES_REQUIRED: '1' }).stdout.trim()).toBe('true');
  });
});

describe('release decisions with the switch off (IDX-1638)', () => {
  it('publishing needs the CI gate only; no regression status', () => {
    for (const regression of ['pending', 'missing', 'failure']) expect(policy.publishDecision({ gate: 'green', regression, regressionRequired: false }).publish).toBe(true);
    expect(policy.publishDecision({ gate: 'red', regression: 'success', regressionRequired: false }).publish).toBe(false);
    expect(policy.publishDecision({ gate: 'pending', regression: 'success', regressionRequired: false }).publish).toBe(false);
  });
  it('the regression is not started', () => {
    const d = policy.regressionStartDecision({ required: false });
    expect(d.start).toBe(false);
    expect(d.reason).toContain(LINE);
    expect(policy.regressionStartDecision({ required: true }).start).toBe(true);
  });
});

describe('scripts print one plain line and exit 0 with the switch off (IDX-1638)', () => {
  it('pretag-check.mjs runs nothing', () => {
    const r = sp('node', ['scripts/release/pretag-check.mjs']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(LINE);
  });
  it('regression.sh posts and runs nothing', () => {
    const r = sp('bash', ['scripts/release/regression.sh', '9.9.9']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(LINE);
  });
  it('regression-start.sh starts nothing', () => {
    const r = sp('bash', ['scripts/release/regression-start.sh', '9.9.9', 'a'.repeat(40)]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(LINE);
  });
  it('live:affected (select-suites --run, also the nightly, release gate and batch entry) runs nothing', () => {
    for (const args of [['--run'], ['--full', '--run'], ['--release-gate', '--run']]) {
      const r = sp('node', ['scripts/live/select-suites.mjs', ...args]);
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe(LINE);
    }
  });
  it('batch-affected.mjs runs nothing', () => {
    const r = sp('node', ['scripts/live/batch-affected.mjs']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(LINE);
  });
  it('nightly.sh checks nothing out', () => {
    const r = sp('bash', ['scripts/live/nightly.sh']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(LINE);
  });
  it('pre-stable.sh lists no suite', () => {
    const r = sp('bash', ['scripts/dev/pre-stable.sh']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(LINE);
    expect(r.stdout).not.toMatch(/^\s+live:\w/m);
  });
});
