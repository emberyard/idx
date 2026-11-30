#!/usr/bin/env node
// IDX-709: the real-CLI smoke test, by hand. Sends ONE tiny prompt ("Reply with the word ok and nothing else") to each installed CLI
// (claude, gemini, grok, cursor-agent, agy) in a throwaway git repo under the OS temp dir, using the logins already on this Mac.
// It never opens a login flow (a signed-out CLI is recorded as signed out), allows 90 s per CLI, removes the repo and the trust keys
// the CLIs added for it, and appends the run to the data folder's real-cli-smoke.json, which Settings > Diagnostics shows.
//
//   pnpm build && pnpm smoke:real [--no-record] [--only=claude,agy]
//
// Costs a few cents of YOUR plans per run (5 prompts at most). Never run it in CI.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const lib = join(root, 'apps/host/dist/smoke/real-smoke.js');
if (!existsSync(lib)) { console.error('Build first: pnpm build'); process.exit(2); }
if (process.env.CI) { console.error('smoke:real uses real logins and real prompts. It does not run in CI.'); process.exit(2); }
const { runRealSmoke, SmokeStore } = await import(pathToFileURL(lib).href);
const { REAL_SMOKE, idxPaths } = await import(pathToFileURL(join(root, 'packages/protocol/dist/config.js')).href);

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
// IDX-1272: the Ask-first probe on Grok through the app's own driver (a file made in the throwaway repo; the delete must come as a request).
const { execFileSync } = await import('node:child_process');
const grokBin = (() => { try { return execFileSync('/bin/zsh', ['-ilc', 'command -v grok'], { encoding: 'utf8' }).trim().split('\n').pop(); } catch { return ''; } })();
const askProbes = [];
if (grokBin && (!only || only.includes('grok-ask-first')) && !process.argv.includes('--no-ask-probe')) {
  const { GrokDriver } = await import(pathToFileURL(join(root, 'packages/adapter-grok/dist/index.js')).href);
  const { GROK_CLI } = await import(pathToFileURL(join(root, 'packages/protocol/dist/config.js')).href);
  askProbes.push({ cli: `grok${REAL_SMOKE.askProbe.suffix}`, make: () => new GrokDriver('real-smoke-ask', { grokPath: () => grokBin, baseEnv: { ...process.env }, extraEnv: () => ({ ...GROK_CLI.leanEnv }) }) });
}
const run = await runRealSmoke({ ...(only ? { only: only.filter((x) => !x.endsWith('-ask-first')) } : {}), askProbes, log: (m) => console.error(`  ${m}`) });
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('CLI', 8)}${pad('RESULT', 11)}${pad('VERSION', 24)}${pad('TIME', 9)}${pad('HARNESS', 9)}DETAIL`);
for (const r of run.results) console.log(`${pad(r.cli, 8)}${pad(r.status, 11)}${pad(r.version ?? '-', 24)}${pad(`${(r.ms / 1000).toFixed(1)} s`, 9)}${pad(r.harness === 'newer' ? 'CHECK' : r.harness, 9)}${r.detail}`);
if (!process.argv.includes('--no-record')) new SmokeStore(join(idxPaths(homedir()).root, REAL_SMOKE.fileName)).add(run);
process.exit(run.results.some((r) => r.status === 'fail' || r.status === 'timeout') ? 1 : 0);
