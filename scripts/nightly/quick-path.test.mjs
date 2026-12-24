// IDX-1701: selection logic of the Nightly quick path and the build debounce.
//   node --test scripts/nightly/quick-path.test.mjs
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
const expect = (v) => ({
  toBe: (x) => assert.equal(v, x),
  toEqual: (x) => assert.deepEqual(v, x),
  toMatch: (re) => assert.match(v, re),
});
import { DEBOUNCE_MS, MAX_WAIT_MS, classifyChanges, decideBuild, designatedRequirement, pickDeveloperId, tokensMainReach, STAGED_REBUILD_MS, waitsForStaged } from './quick-path.mjs';

const T = 1_000_000_000_000;

describe('a build already waiting to go in (ticket 1919)', () => {
  const builtAt = new Date(T).toISOString();
  it('is kept while Nightly is in use, for an hour', () => {
    expect(waitsForStaged({ now: T + 60_000, stagedBuiltAt: builtAt, busy: true })).toBe(true);
    expect(waitsForStaged({ now: T + STAGED_REBUILD_MS, stagedBuiltAt: builtAt, busy: true })).toBe(false);
  });
  it('never holds back a build that can go in now, or one with no build time', () => {
    expect(waitsForStaged({ now: T + 60_000, stagedBuiltAt: builtAt, busy: false })).toBe(false);
    expect(waitsForStaged({ now: T, stagedBuiltAt: undefined, busy: true })).toBe(false);
  });
});

describe('decideBuild (debounce)', () => {
  it('waits while dev is still moving, and says how long', () => {
    const r = decideBuild({ now: T + 60_000, tipAt: T });
    expect(r.build).toBe(false);
    expect(r.waitMs).toBe(DEBOUNCE_MS - 60_000);
  });
  it('builds once the tip has been still for the debounce time', () => {
    expect(decideBuild({ now: T + DEBOUNCE_MS, tipAt: T }).build).toBe(true);
    expect(decideBuild({ now: T + DEBOUNCE_MS - 1, tipAt: T }).build).toBe(false);
  });
  it('a new merge restarts the quiet time (the tip is newer than the first unbuilt commit)', () => {
    const r = decideBuild({ now: T + 10 * 60_000, tipAt: T + 9 * 60_000, oldestUnbuiltAt: T });
    expect(r.build).toBe(false);
  });
  it('a busy afternoon cannot starve Nightly: the oldest unbuilt commit caps the wait', () => {
    const r = decideBuild({ now: T + MAX_WAIT_MS, tipAt: T + MAX_WAIT_MS - 1000, oldestUnbuiltAt: T });
    expect(r.build).toBe(true);
    expect(r.why).toMatch(/oldest unbuilt/);
  });
  it('the wait never runs past the cap', () => {
    const r = decideBuild({ now: T + MAX_WAIT_MS - 30_000, tipAt: T + MAX_WAIT_MS - 10_000, oldestUnbuiltAt: T });
    expect(r.build).toBe(false);
    expect(r.waitMs).toBe(30_000);
  });
  it('a clock behind the commit time counts as just landed, never negative', () => {
    expect(decideBuild({ now: T - 5000, tipAt: T }).build).toBe(false);
  });
  it('without an oldest-unbuilt time the tip time is used', () => {
    expect(decideBuild({ now: T + DEBOUNCE_MS, tipAt: T, oldestUnbuiltAt: null }).build).toBe(true);
  });
});

describe('classifyChanges (quick path)', () => {
  it('renderer source and public files are window-only', () => {
    expect(classifyChanges(['apps/renderer/src/chat/Row.tsx', 'apps/renderer/public/a.png', 'apps/renderer/index.html']).quick).toBe(true);
  });
  it('tests, markdown and docs never block', () => {
    expect(classifyChanges(['apps/renderer/src/a.tsx', 'apps/host/src/a.test.ts', 'README.md', 'docs/x/y.png']).quick).toBe(true);
    expect(classifyChanges(['docs/DEVELOPING.md']).quick).toBe(true);
  });
  it('a test-only change is still not a main-process change', () => {
    expect(classifyChanges(['apps/desktop/src/main/a.test.ts']).quick).toBe(true);
  });
  it('main, host, preload, phone and mobile code need the full build', () => {
    for (const p of ['apps/desktop/src/main/index.ts', 'apps/desktop/src/preload/a.ts', 'apps/host/src/a.ts', 'apps/phone/src/a.ts', 'apps/mobile/a.ts']) {
      const r = classifyChanges(['apps/renderer/src/a.tsx', p]);
      expect(r.quick).toBe(false);
      expect(r.blockers).toEqual([p]);
    }
  });
  it('markdown that ships in the app is never neutral', () => {
    expect(classifyChanges(['apps/renderer/src/a.tsx', 'packages/protocol/rules/working-rules.default.md']).quick).toBe(false);
    expect(classifyChanges(['apps/renderer/src/a.tsx', 'apps/desktop/resources/notes.md']).quick).toBe(false);
    expect(classifyChanges(['apps/renderer/src/a.tsx', 'README.md', 'docs/x.md']).quick).toBe(true);
  });
  it('protocol is never shown to be renderer-only', () => {
    expect(classifyChanges(['packages/protocol/src/config.ts']).quick).toBe(false);
    expect(classifyChanges(['packages/protocol/rules/working-rules.default.md']).quick).toBe(false); // ships as an app resource
  });
  it('dependency, lockfile, build config and updater changes are full', () => {
    for (const p of ['pnpm-lock.yaml', 'package.json', 'apps/renderer/package.json', 'apps/desktop/electron-builder.ts', 'scripts/nightly/update.mjs', 'apps/desktop/build/entitlements.mac.plist']) {
      expect(classifyChanges([p]).quick).toBe(false);
    }
  });
  it('tokens are quick unless the main process bundles that file', () => {
    expect(classifyChanges(['packages/tokens/src/kit.ts']).quick).toBe(true);
    expect(classifyChanges(['packages/tokens/src/color.ts'], { tokensMainFiles: ['packages/tokens/src/color.ts'] }).quick).toBe(false);
    expect(classifyChanges(['packages/tokens/src/index.ts']).quick).toBe(false);
    expect(classifyChanges(['packages/tokens/package.json']).quick).toBe(false);
  });
  it('an empty or unknown path never passes by accident', () => {
    expect(classifyChanges(['weird/new/dir/file.ts']).quick).toBe(false);
  });
});

describe('tokensMainReach', () => {
  it('follows relative imports from the file main uses', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tok-'));
    const d = join(repo, 'packages/tokens/src');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'index.ts'), "export * from './win.js';\nexport * from './kit.js';\n");
    writeFileSync(join(d, 'win.ts'), "import { dark } from './color.js';\nexport function windowBackground() { return dark; }\n");
    writeFileSync(join(d, 'color.ts'), 'export const dark = "#000";\n');
    writeFileSync(join(d, 'kit.ts'), 'export const k = 1;\n');
    expect([...tokensMainReach(repo)].sort()).toEqual(['packages/tokens/src/color.ts', 'packages/tokens/src/win.ts']);
  });
});

describe('pickDeveloperId (IDX-1714)', () => {
  const H = 'AFE8FC33DEFAB38BCDCEA0FC08AAA58AE492C3A9';
  it('returns the hash and the name of the Developer ID Application line, skipping Apple Development', () => {
    const out = `  1) 798E4708E0EC82C3AF0C0861546AE2D8F540C194 "Apple Development: Created via API (6UF8QJM4PK)"\n  2) ${H} "Developer ID Application: Rahul Soni (83QS27FD9B)"\n     2 valid identities found\n`;
    expect(pickDeveloperId(out)).toEqual({ hash: H, name: 'Rahul Soni (83QS27FD9B)', full: 'Developer ID Application: Rahul Soni (83QS27FD9B)' });
  });
  it('skips an expired or revoked Developer ID line and takes the next', () => {
    const out = `  1) ${'B'.repeat(40)} "Developer ID Application: Old (AAAA) (CSSMERR_TP_CERT_EXPIRED)"\n  2) ${H} "Developer ID Application: New (BBBB)"\n`;
    expect(pickDeveloperId(out)?.hash).toBe(H);
  });
  it('is null with no Developer ID identity, or no output', () => {
    expect(pickDeveloperId('  1) ' + 'A'.repeat(40) + ' "Apple Development: x (Y)"')).toBe(null);
    expect(pickDeveloperId('')).toBe(null);
    expect(pickDeveloperId(undefined)).toBe(null);
  });
});

describe('designatedRequirement (IDX-1714)', () => {
  const dr = 'identifier "x" and anchor apple generic';
  it('reads stdout, where codesign -d -r- puts it when piped (the old stderr-only read always failed)', () => {
    expect(designatedRequirement({ stdout: `designated => ${dr}\n`, stderr: 'Executable=/a/b\n' })).toBe(dr);
  });
  it('still reads stderr when a macOS version uses it', () => {
    expect(designatedRequirement({ stdout: '', stderr: `Executable=/a\ndesignated => ${dr}\n` })).toBe(dr);
  });
  it('is undefined when there is none', () => {
    expect(designatedRequirement({ stdout: '', stderr: 'Executable=/a\n' })).toBe(undefined);
    expect(designatedRequirement(undefined)).toBe(undefined);
  });
});
