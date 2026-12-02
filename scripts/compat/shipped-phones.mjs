#!/usr/bin/env node
// IDX-1365: every iPhone app build that is out must still pair with, and connect to, a Mac built from this tree, as a caller on the
// Wi-Fi. A phone gets new JS from the Mac only AFTER it has paired, so a host change that breaks a shipped phone strands it.
//
// For each client in scripts/compat/shipped-phones.json: a checkout of the commit its embedded JS came from (git archive, cached under
// ~/.cache/idx-shipped-phones/<sha>, deps installed offline from the pnpm store), our driver test copied into its apps/mobile/test/,
// and its own jest run against a Mac started from THIS tree by apps/host/test/phone-shipped-compat.harness.test.ts (loopback, random
// high ports, every phone connection made to look like it came over the Wi-Fi). Prints each request the app made and the Mac's answer.
//
// Usage: node scripts/compat/shipped-phones.mjs [--only <id>]   Exit 1 when any case does not match its expectation.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const spec = JSON.parse(readFileSync(join(root, 'scripts/compat/shipped-phones.json'), 'utf8'));
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const cacheRoot = process.env.IDX_SHIPPED_PHONES_CACHE || join(homedir(), '.cache', 'idx-shipped-phones');
const ws = realpathSync(join(root, 'apps/host/node_modules/ws'));

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${(r.stderr || r.stdout || '').slice(-2000)}`);
  return r.stdout;
}

/** A checkout of `commit` with its own dependencies (made once, then reused). */
function checkout(commit) {
  const sha = sh('git', ['-C', root, 'rev-parse', `${commit}^{commit}`]).trim();
  const dir = join(cacheRoot, sha);
  if (existsSync(join(dir, '.ready'))) return dir;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tar = spawnSync('git', ['-C', root, 'archive', '--format=tar', sha], { maxBuffer: 1 << 30 });
  if (tar.status !== 0) throw new Error(`git archive ${sha} failed`);
  const x = spawnSync('tar', ['-x', '-C', dir], { input: tar.stdout });
  if (x.status !== 0) throw new Error('tar -x failed');
  // No downloads: everything comes from the local pnpm store (the shipped commit's lockfile).
  sh('pnpm', ['--dir', dir, 'install', '--offline', '--frozen-lockfile', '--ignore-scripts'], { env: { ...process.env, CI: '1' } });
  writeFileSync(join(dir, '.ready'), sha);
  return dir;
}

function run(cmd, args, opts) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { out += b; });
    const t = setTimeout(() => p.kill('SIGKILL'), 240_000);
    p.on('close', (code) => { clearTimeout(t); ok({ code, out }); });
  });
}

let failed = 0;
// IDX-1618: the cases are independent (own data folder, OS-chosen ports, own output folder), and each one is mostly a cold vitest start
// plus a jest start. Run them a few at a time instead of one after the other: 10 cases took 7 to 8 minutes on a busy Mac, past the
// 600 s limit of `pnpm check:pr`. The report is still printed in the order of the file.
const CONCURRENCY = Math.max(1, Number(process.env.IDX_SHIPPED_PHONES_JOBS) || 4);
const dirs = new Map();
const jobs = [];
for (const c of spec.clients) {
  if (only && c.id !== only) continue;
  try { dirs.set(c.id, checkout(c.commit)); } catch (e) { console.log(`FAIL ${c.id}: could not prepare a checkout of ${c.commit}: ${e.message}`); failed += 1; continue; }
  copyFileSync(join(root, 'scripts/compat/shipped-phone-client.test.ts'), join(dirs.get(c.id), 'apps/mobile/test/zz-shipped-phone-client.test.ts'));
  for (const k of c.cases) jobs.push({ c, k, dir: dirs.get(c.id) });
}

async function runCase({ c, k, dir }, slot, attempt = 1) {
  const lines = [];
  const out = mkdtempSync(join(tmpdir(), 'idx-shipped-'));
  const env = { ...process.env, IDX_COMPAT_OUT: out, IDX_COMPAT_WS: ws, IDX_COMPAT_KEY: c.deviceKey ? 'on' : 'off', IDX_COMPAT_CHANNEL: c.channel, IDX_COMPAT_PLAIN: k.plain, IDX_COMPAT_VIA: k.via ?? 'qr', IDX_COMPAT_PORT_BAND: String(CONCURRENCY > 1 ? 41000 + slot * 1000 : 0) };
  const [mac, phone] = await Promise.all([
    run(join(root, 'apps/host/node_modules/.bin/vitest'), ['run', 'test/phone-shipped-compat.harness.test.ts'], { cwd: join(root, 'apps/host'), env }),
    run(join(dir, 'apps/mobile/node_modules/.bin/jest'), ['--ci', 'zz-shipped-phone-client'], { cwd: join(dir, 'apps/mobile'), env }),
  ]);
  const read = (f) => { try { return JSON.parse(readFileSync(join(out, f), 'utf8')); } catch { return null; } };
  const m = read('mac.json');
  const p = read('client.json');
  // Cases run side by side and each picks its ports from the OS a moment before it listens: if two picked the same one, only the loser
  // reports "Not listening" (the sealed port is the main one plus an offset, so a clash is likelier than it looks) and nothing about pairing was tried. That is a clash between runs, not a verdict: run that case again.
  if (!m && attempt < 5 && /Not listening/.test(mac.out)) { rmSync(out, { recursive: true, force: true }); return runCase({ c, k, dir }, slot, attempt + 1); }
  const problems = [];
  if (!m) problems.push(`the Mac side did not finish:\n${mac.out.slice(-1500)}`);
  if (!p) problems.push(`the phone side did not finish:\n${phone.out.slice(-1500)}`);
  if (m && p) {
    if (!p.parsed) problems.push('the app did not read the QR');
    if (k.expect === 'pairs') {
      if (p.pair !== 'ok') problems.push(`pairing: ${p.pair}`);
      if (!/^ok:[1-9]/.test(p.connect)) problems.push(`first connect: ${p.connect}`);
      if (m.devices.length !== 1 || m.devices[0].pending) problems.push(`the Mac recorded ${JSON.stringify(m.devices)}`);
    } else {
      if (p.pair === 'ok') problems.push('paired, expected a refusal');
      if (m.devices.length !== 0) problems.push(`a refused pairing left ${JSON.stringify(m.devices)} on the Mac`);
      if (k.refusal && m.refusal !== k.refusal) problems.push(`the Mac's reason: ${m.refusal}, expected ${k.refusal}`);
      // IDX-1369 (review 3, F-1): a code that travelled in the clear must be ended on the Mac.
      if (k.codeEnded && m.codeEnded !== true) problems.push('the code sent in the clear is still live on the Mac');
    }
  }
  const ok = problems.length === 0;
  lines.push(`${ok ? 'PASS' : 'FAIL'} ${c.id} (unencrypted home Wi-Fi ${k.plain}${k.via === 'typed' ? ', typed address' : ''}): expected ${k.expect}; phone pair=${p?.pair ?? '?'} connect=${p?.connect ?? '?'}; Mac devices=${m?.devices.length ?? '?'} refusal=${m?.refusal ?? '-'}`);
  for (const line of [...(m?.log ?? []), ...(p?.log ?? [])]) lines.push(`    ${line}`);
  for (const pr of problems) lines.push(`    problem: ${pr}`);
  rmSync(out, { recursive: true, force: true });
  return { ok, lines };
}

const results = new Array(jobs.length);
let next = 0;
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async (_, slot) => {
  while (next < jobs.length) { const i = next; next += 1; results[i] = await runCase(jobs[i], slot); }
}));
for (const r of results) { if (!r.ok) failed += 1; for (const l of r.lines) console.log(l); }
console.log(failed ? `shipped phones: ${failed} case(s) FAILED` : 'shipped phones: every shipped iPhone app pairs as expected');
process.exit(failed ? 1 : 0);
