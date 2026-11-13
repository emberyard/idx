// IDX-543: the hotfix ticket body for a failed post-publish regression (no network: only the pure builder).
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const { buildPayload, main } = (await import(new URL('../../../scripts/release/hotfix-ticket.mjs', import.meta.url).href)) as any;

describe('hotfix ticket payload', () => {
  const p = buildPayload({ version: '0.1.42', sha: 'abc123', suites: ['trust', 'approvals'], logPath: '/tmp/x.log' });
  it('names the version, commit and failed suites', () => {
    expect(p.fields.summary).toBe('HOTFIX check: full regression failed on v0.1.42 (live:trust, live:approvals)');
    expect(p.fields.description).toContain('abc123');
    expect(p.fields.description).toContain('live:trust, live:approvals');
    expect(p.fields.description).toContain('AFTER v0.1.42 was published');
  });
  it('says the publish was stopped when it was not public yet', () => {
    expect(buildPayload({ version: '0.1.42', sha: 'a', suites: [], published: false }).fields.description).toContain('promote.sh will not publish it');
  });
  it('is a High Bug in IDX assigned to Claude Code with an estimate', () => {
    expect(p.fields.project.key).toBe('IDX'); expect(p.fields.issuetype.name).toBe('Bug');
    expect(p.fields.priority.name).toBe('P1- HIGH'); expect(p.fields.timetracking.originalEstimate).toBe('1h');
  });
  it('a missing flag value exits 2 instead of throwing', async () => {
    expect(await main(['--version'])).toBe(2);
    expect(await main(['--sha'])).toBe(2);
    expect(await main(['--suites'])).toBe(2);
    expect(await main(['--version', '1.2.3', '--sha'])).toBe(2);
    expect(await main(['--version', '1.2.3', '--sha', 'abc', '--dry-run'])).toBe(0);
  });
  it('the documented relative command reaches dry-run and does not call Jira', () => {
    const r = spawnSync('node', ['scripts/release/hotfix-ticket.mjs', '--version', '0.1.42', '--sha', 'abc', '--suites', 'trust', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('v0.1.42');
    expect(r.stdout).toContain('live:trust');
  });
});
