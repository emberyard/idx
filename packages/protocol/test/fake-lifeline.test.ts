// Ticket 1377: test fakes and their keep-alive children never outlive the test that started them (332 orphans of
// `node -e setInterval(() => {}, 1 << 30)` were found on the owner's Mac on 23 Nov 2026). Three things are pinned here:
//   1. static guard: a test, fixture or script that keeps a process alive with an empty interval goes through scripts/live/fake-lifeline.mjs
//      (imports it, or carries its LIFELINE_BLOCK verbatim because the live checks copy fakes into scratch bin folders);
//   2. a real keep-alive child (and a real fake carrying the block) ends within a few seconds after its parent is SIGKILLed;
//   3. scripts/dev/kill-orphan-fakes.mjs matches only the exact signature AND a gone parent.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KEEPALIVE_CODE, LIFELINE_BLOCK, keepAliveCode, killTracked, spawnKeepAlive } from '../../../scripts/live/fake-lifeline.mjs';

const ROOT = new URL('../../../', import.meta.url).pathname;
const killer = (await import(new URL('../../../scripts/dev/kill-orphan-fakes.mjs', import.meta.url).href)) as {
  findOrphans: (ps: string) => Array<{ pid: number; ppid: number; command: string }>;
  isFakeKeepAlive: (command: string) => boolean;
};

/** An interval that does nothing: the way a fake keeps its process up. */
const EMPTY_INTERVAL = /setInterval\(\s*(?:\(\s*\)|_|\(_\))\s*=>\s*(?:\{\s*\}|undefined|void 0|null)\s*,|setInterval\(\s*function\s*\(\)\s*\{\s*\}/;
const EXEMPT = new Set(['scripts/live/fake-lifeline.mjs', 'packages/protocol/test/fake-lifeline.test.ts']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'ios', 'android', 'out', 'build', 'coverage']);
/** Where test processes are started from: anything under scripts/, a test folder, a fixture, a *.test.* file or a fake-* file. */
const testish = (rel: string) => rel.startsWith('scripts/') || /(^|\/)(test|tests|__tests__|fixtures)\//.test(rel) || /\.test\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)fake-[^/]*$/.test(rel);

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(?:[cm]?js|[cm]?ts|tsx)$/.test(name) && !name.endsWith('.d.ts') && !name.endsWith('.d.mts')) out.push(relative(ROOT, p));
    }
  };
  for (const top of ['apps', 'packages', 'scripts']) walk(join(ROOT, top));
  return out;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok: () => boolean, ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return ok(); };
const pids: number[] = [];
const dirs: string[] = [];
afterEach(() => {
  killTracked();
  for (const pid of pids.splice(0)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('ticket 1377 static guard: keep-alive processes go through fake-lifeline', () => {
  const files = sourceFiles().filter(testish);

  it('scans the places fakes live (sanity)', () => {
    expect(files).toContain('scripts/live/fake-claude-sdk.mjs');
    expect(files).toContain('apps/host/test/instance-lock.test.ts');
    expect(files).toContain('packages/adapter-gemini/src/fixtures/fake-agy.mjs');
  });

  it('every file that keeps a process up with an empty interval imports the helper or carries its block', () => {
    const offenders = files.filter((f) => !EXEMPT.has(f)).filter((f) => {
      const s = readFileSync(join(ROOT, f), 'utf8');
      return EMPTY_INTERVAL.test(s) && !s.includes(LIFELINE_BLOCK) && !/from\s+['"][./]+(?:[^'"]*\/)?fake-lifeline\.mjs['"]/.test(s);
    });
    expect(offenders, 'use keepAliveCode()/spawnKeepAlive() from scripts/live/fake-lifeline.mjs, or paste its LIFELINE_BLOCK into the fake').toEqual([]);
  });

  it('every inlined lifeline block is the canonical text', () => {
    const drifted = files.filter((f) => !EXEMPT.has(f)).filter((f) => {
      const s = readFileSync(join(ROOT, f), 'utf8');
      return s.includes('idx-fake-lifeline v1') && !s.includes(LIFELINE_BLOCK);
    });
    expect(drifted).toEqual([]);
  });

  it('the old bare keep-alive signature is gone from every spawner', () => {
    const old = files.filter((f) => f !== 'scripts/dev/kill-orphan-fakes.mjs' && !EXEMPT.has(f))
      .filter((f) => /\[\s*'-e'\s*,\s*'setInterval\(/.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(old).toEqual([]);
  });

  it('the guard catches a new offender (a fake with a bare keep-alive and no lifeline)', () => {
    const bad = "import { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)']);\n";
    expect(EMPTY_INTERVAL.test(bad) && !bad.includes(LIFELINE_BLOCK)).toBe(true);
  });
});

describe('ticket 1377 a keep-alive ends after its parent is SIGKILLed', () => {
  /** A throwaway parent: starts `child` source with node, prints the child's pid, then waits (capped, tracked, killed in afterEach). */
  async function parentOf(childArgs: string[]): Promise<{ parent: number; child: number }> {
    const p = spawnKeepAlive(`const c=require('node:child_process').spawn(process.execPath,${JSON.stringify(childArgs)},{stdio:'ignore'});process.stdout.write(c.pid+'\\n')`, { stdio: ['ignore', 'pipe', 'ignore'] });
    const child = await new Promise<number>((resolve, reject) => {
      p.stdout!.once('data', (b: Buffer) => resolve(Number(String(b).trim())));
      p.once('exit', () => reject(new Error('parent exited early')));
    });
    pids.push(child);
    return { parent: p.pid!, child };
  }

  it('KEEPALIVE_CODE child: gone within 5 s of the parent\'s SIGKILL, alive before', async () => {
    const { parent, child } = await parentOf(['-e', KEEPALIVE_CODE]);
    expect(await until(() => alive(child), 2000)).toBe(true);
    await new Promise((r) => setTimeout(r, 500));
    expect(alive(child)).toBe(true); // a keep-alive: it stays while its parent lives
    process.kill(parent, 'SIGKILL');
    expect(await until(() => !alive(child), 5000)).toBe(true);
  }, 15_000);

  it('a fake carrying LIFELINE_BLOCK (and its old `setInterval(() => {}, 1 << 30)`) ends within 5 s of its parent\'s SIGKILL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-lifeline-'));
    dirs.push(dir);
    const fake = join(dir, 'fake.mjs');
    writeFileSync(fake, `${LIFELINE_BLOCK}\nsetInterval(() => {}, 1 << 30);\n`);
    const { parent, child } = await parentOf([fake]);
    expect(await until(() => alive(child), 2000)).toBe(true);
    process.kill(parent, 'SIGKILL');
    expect(await until(() => !alive(child), 5000)).toBe(true);
  }, 15_000);

  it('the hard cap ends a keep-alive whose parent never goes away', async () => {
    const c = spawnKeepAlive('', { stdio: 'ignore', env: { ...process.env, IDX_FAKE_MAX_LIFE_MS: '300' } });
    pids.push(c.pid!);
    expect(await until(() => c.exitCode !== null, 5000)).toBe(true);
    expect(c.exitCode).toBe(0);
  }, 10_000);

  it('keepAliveCode(body) runs the body first and keeps the same lifeline', () => {
    expect(keepAliveCode()).toBe(KEEPALIVE_CODE);
    expect(keepAliveCode("console.log('held')")).toBe(KEEPALIVE_CODE.replace('*/', "*/console.log('held');"));
  });
});

describe('ticket 1377 kill-orphan-fakes matches only the exact signature with a gone parent', () => {
  const node = '/Users/x/.nvm/versions/node/v22.22.2/bin/node';
  it('matches the old and the new signature, orphaned only', () => {
    const ps = [
      `  101     1 ${node} -e setInterval(() => {}, 1 << 30)`,
      `  102     1 ${node} -e ${KEEPALIVE_CODE}`,
      `  103   555 ${node} -e setInterval(() => {}, 1 << 30)`, // parent alive: a running test's helper
      `  104     1 ${node} -e setInterval(() => {}, 1 << 30); extra`, // not exact
      `  105     1 ${node} -e setInterval(() => {}, 1000)`, // other code
      `  106     1 /usr/bin/python3 -e setInterval(() => {}, 1 << 30)`, // not node
      `  107     1 ${node} /tmp/bin/claude -e setInterval(() => {}, 1 << 30)`, // extra args
      `  108     1 /Applications/IDX.app/Contents/MacOS/IDX -e setInterval(() => {}, 1 << 30)`, // never the app
    ].join('\n');
    expect(killer.findOrphans(ps).map((r) => r.pid)).toEqual([101, 102]);
  });
  it('isFakeKeepAlive is exact', () => {
    expect(killer.isFakeKeepAlive(`node -e setInterval(() => {}, 1 << 30)`)).toBe(true);
    expect(killer.isFakeKeepAlive(`${node} -e setInterval(() => {}, 1 << 30) `)).toBe(false);
    expect(killer.isFakeKeepAlive(`${node} -e x setInterval(() => {}, 1 << 30)`)).toBe(false);
  });
});
