// IDX-1433: a live suite that aborts half way used to print "FAIL 5 of 23 checks" while 80 written checks never ran. `results()` now
// prints a coverage line at exit naming the literal checks of the calling script that never ran. Pure part + one real aborted run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const LIB = join(new URL('../../../', import.meta.url).pathname, 'scripts/live/lib.mjs');
const { notRunChecks } = (await import(/* @vite-ignore */ LIB)) as {
  notRunChecks: (src: string, ran: string[]) => { written: number; templated: number; notRun: string[] };
};

describe('live coverage line (scripts/live/lib.mjs)', () => {
  it('counts literal check names in the source, lists the ones that never ran, and only counts names built with ${}', () => {
    const src = [
      "check('first one', a);",
      'check("second \\"quoted\\"", b);',
      'check(`third plain`, c);',
      'check(`built ${n}`, d);',
      "check('first one', again); // the same name twice is one written check",
      "checkSomething('not a check', x);",
      "check('script ran to the end', false, String(err)); // only recorded on a crash",
      "document.fonts.check('14px \"Inter Bundled\"'); obj.check('a method, not the harness check', y);",
    ].join('\n');
    expect(notRunChecks(src, ['first one'])).toEqual({ written: 3, templated: 1, notRun: ['second "quoted"', 'third plain'] });
    expect(notRunChecks(src, ['first one', 'second "quoted"', 'third plain']).notRun).toEqual([]);
  });

  it('a script that throws after its first check prints which named checks never ran', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-cov-'));
    try {
      const script = join(dir, 'fake-check.mjs');
      writeFileSync(script, [
        `import { results } from ${JSON.stringify(pathToFileURL(LIB).href)};`,
        'const { check } = results();',
        "check('ran fine', true);",
        "try { throw new Error('boom'); check('never reached', true); check('also never', true); } catch { process.exitCode = 1; }",
      ].join('\n'));
      const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
      delete env.FORCE_COLOR;
      const r = spawnSync(process.execPath, ['--no-warnings', script], { encoding: 'utf8', env });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('coverage: 1 checks ran, 0 failed; 2 of 3 named checks in fake-check.mjs never ran');
      expect(r.stdout).toContain('not run: "never reached", "also never"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
