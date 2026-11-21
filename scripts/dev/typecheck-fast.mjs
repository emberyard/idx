#!/usr/bin/env node
// IDX-1275: the merge gate's typecheck. Same compiler settings as each package's own `typecheck` script, with two differences:
//   1. test files are left out (*.test.*, test/, __tests__/): the full typecheck with tests runs daily (scripts/dev/daily.sh),
//   2. it is incremental: each config keeps a build-info file under <package>/node_modules/.cache/idx-typecheck/, so a second run in
//      the same worktree re-checks only what changed and what depends on it.
// It reads `tsc -p <config>` from the package's typecheck script, so a package with two configs (the phone's service worker) checks both.
// The generated configs extend the package's own config and live next to the build-info files, inside the package's node_modules so
// `types` (node, vite/client) resolve exactly as they do for the package's own config; no tracked file changes.
//   node scripts/dev/typecheck-fast.mjs @idx/renderer @idx/desktop     (names, or "all")
//   TC_JOBS=3 (packages at once, default 3)   --list (print the generated configs and exit)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIGHT_PACKAGES } from '../ci/classify-changes.mjs';

export const TEST_GLOBS = ['**/*.test.ts', '**/*.test.tsx', '**/*.test.mts', '**/*.test.cts', '**/test/**', '**/tests/**', '**/__tests__/**'];

/** Pure: the configs a typecheck script names (`tsc -p a.json --noEmit && tsc -p b.json`), in order. */
export function configsOf(script) {
  return [...String(script).matchAll(/\btsc\s+(?:[^&|;]*?\s)?-p\s+(\S+)/g)].map((m) => m[1]);
}

/** Pure: strip // and /* *\/ comments and trailing commas so a tsconfig parses as JSON. Strings are left alone. */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0, s = String(text); i < s.length; i++) {
    const c = s[i];
    if (c === '"') { const j = s.indexOf('"', i + 1); let k = j; while (k > 0 && s[k - 1] === '\\') k = s.indexOf('"', k + 1); out += s.slice(i, k + 1); i = k; continue; }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 1; continue; }
    out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** The `exclude` list a config ends up with: its own, else the one it extends (relative paths made absolute against their own file). */
export function inheritedExclude(configPath, read = (p) => readFileSync(p, 'utf8')) {
  const j = parseJsonc(read(configPath));
  if (Array.isArray(j.exclude)) return j.exclude.map((e) => (isAbsolute(e) ? e : resolve(dirname(configPath), e)));
  if (typeof j.extends === 'string' && j.extends.startsWith('.')) return inheritedExclude(resolve(dirname(configPath), j.extends), read);
  return [];
}

/** Pure: the generated config for one package config. */
export function fastConfig({ pkgDir, config, exclude, buildInfo }) {
  return {
    extends: join(pkgDir, config),
    compilerOptions: { noEmit: true, incremental: true, tsBuildInfoFile: buildInfo },
    exclude: [...exclude, ...TEST_GLOBS.map((g) => join(pkgDir, g)), join(pkgDir, 'node_modules'), join(pkgDir, 'dist')],
  };
}

export function plan(root, names) {
  const want = names.includes('all') ? LIGHT_PACKAGES.map(([, n]) => n) : names;
  const out = [];
  for (const name of want) {
    const hit = LIGHT_PACKAGES.find(([, n]) => n === name);
    if (!hit) throw new Error(`unknown package ${name}`);
    const pkgDir = join(root, hit[0].replace(/\/$/, ''));
    if (!existsSync(join(pkgDir, 'package.json'))) continue;
    const cache = join(pkgDir, 'node_modules/.cache/idx-typecheck');
    const script = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).scripts?.typecheck ?? '';
    for (const config of configsOf(script)) {
      const slug = config.replace(/[^A-Za-z0-9]/g, '_');
      const file = join(cache, `${slug}.json`);
      const cfg = fastConfig({ pkgDir, config, exclude: inheritedExclude(join(pkgDir, config)), buildInfo: join(cache, `${slug}.tsbuildinfo`) });
      out.push({ name, pkgDir, config, file, cache, cfg });
    }
  }
  return out;
}

function run(item) {
  return new Promise((done) => {
    const t0 = Date.now();
    const chunks = [];
    const child = spawn('pnpm', ['--dir', item.pkgDir, 'exec', 'tsc', '-p', item.file], { env: process.env });
    child.stdout.on('data', (d) => chunks.push(String(d)));
    child.stderr.on('data', (d) => chunks.push(String(d)));
    child.on('error', (e) => { chunks.push(e.message); });
    child.on('close', (code) => done({ ...item, ok: code === 0, ms: Date.now() - t0, out: chunks.join('') }));
  });
}

async function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const names = argv.filter((a) => !a.startsWith('--')).flatMap((a) => a.split(',')).filter(Boolean);
  if (!names.length) { console.error('usage: typecheck-fast.mjs <package names | all> [--list]'); return 2; }
  const items = plan(root, names);
  for (const it of items) { mkdirSync(it.cache, { recursive: true }); writeFileSync(it.file, `${JSON.stringify(it.cfg, null, 2)}\n`); }
  if (argv.includes('--list')) { for (const it of items) console.log(`${it.name} ${it.config} -> ${it.file}`); return 0; }
  const limit = Math.max(1, Number(process.env.TC_JOBS) || 3);
  const results = [];
  let next = 0;
  const worker = async () => { while (next < items.length) { const r = await run(items[next++]); results.push(r); console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${(r.ms / 1000).toFixed(1).padStart(6)}s  ${r.name} (${r.config})`); if (!r.ok) console.log(r.out.trim()); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
