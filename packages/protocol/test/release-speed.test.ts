import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const timings = (await import(new URL('../../../scripts/release/step-timings.mjs', import.meta.url).href)) as {
  formatStepTimings: (payload: unknown) => string;
  stepDurations: (payload: unknown) => { job: string; step: string; conclusion: string; seconds: number | null }[];
};

describe('release step timings (IDX-545)', () => {
  const payload = {
    jobs: [{
      name: 'build-mac',
      steps: [
        { name: 'Install dependencies', conclusion: 'success', started_at: '2026-11-01T05:38:20Z', completed_at: '2026-11-01T05:39:05Z' },
        { name: 'Still running', conclusion: null, started_at: '2026-11-01T05:39:05Z', completed_at: null },
      ],
    }],
  };

  it('reports whole seconds and leaves an open step blank', () => {
    expect(timings.stepDurations(payload)).toEqual([
      { job: 'build-mac', step: 'Install dependencies', conclusion: 'success', seconds: 45 },
      { job: 'build-mac', step: 'Still running', conclusion: '', seconds: null },
    ]);
    expect(timings.formatStepTimings(payload)).toBe([
      'step\tseconds\tconclusion',
      'Install dependencies\t45\tsuccess',
      'Still running\t\t',
    ].join('\n'));
    const skewed = {
      jobs: [{ name: 'build-mac', steps: [{ name: 'Clock skew', conclusion: 'success', started_at: '2026-11-01T05:39:05Z', completed_at: '2026-11-01T05:39:00Z' }] }],
    };
    expect(timings.stepDurations(skewed)[0]!.seconds).toBeNull();
    const instant = {
      jobs: [{ name: 'build-mac', steps: [{ name: 'Zero', conclusion: 'success', started_at: '2026-11-01T05:39:05Z', completed_at: '2026-11-01T05:39:05Z' }] }],
    };
    expect(timings.stepDurations(instant)[0]!.seconds).toBe(0);
  });

  it('the release workflow pins the store outside the workspace and does not publish on a dry run', () => {
    const workflow = readFileSync(new URL('../../../.github/workflows-mac/release.yml', import.meta.url), 'utf8');
    expect(workflow).toContain('Library/Caches/idx-release/pnpm-store');
    expect(workflow).toContain('--store-dir "$npm_config_store_dir"');
    expect(workflow).toContain('fetch-depth: 1');
    const upload = workflow.indexOf('- name: Upload assets');
    expect(workflow.slice(upload, upload + 220)).toContain("github.event_name != 'workflow_dispatch'");
    expect(workflow).toContain('scripts/release/step-timings.mjs');
  });

  it('one tag cannot run two uploads at once, and the Mac build stops after 90 minutes (IDX-992)', () => {
    const text = readFileSync(new URL('../../../.github/workflows-mac/release.yml', import.meta.url), 'utf8');
    expect(text).toContain('group: release-${{ github.ref }}');
    expect(text).toContain('cancel-in-progress: false');
    const job = text.slice(text.indexOf('build-mac:'), text.indexOf('steps:'));
    expect(job).toContain('timeout-minutes: 90');
  });
});
