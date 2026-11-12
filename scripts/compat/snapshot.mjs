#!/usr/bin/env node
// IDX-746 P2: record the phone-facing protocol of a release as JSON (packages/protocol/fixtures/host/<version>.json).
//
//   node scripts/compat/snapshot.mjs --record 0.1.59          read the v0.1.59 git tag (git archive), write the fixture
//   node scripts/compat/snapshot.mjs --backfill 0.1.50 0.1.59 record every tag in between that has no fixture yet
//   node scripts/compat/snapshot.mjs --tree                   print the snapshot of the working tree (no write)
//   node scripts/compat/snapshot.mjs --check                  the working tree against the newest recorded release (CI; exit 1 on a break)
//
// Read-only on git (git archive of one tag into a temp folder), no network, no real CLI. Old source is loaded with vite's SSR loader so
// TypeScript and its `.js` import suffixes work; `zod` resolves from this repo's packages/protocol (the tag's own zod is not installed).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const protocolDir = join(root, 'packages', 'protocol');
const fixtureDir = join(protocolDir, 'fixtures', 'host');
const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

/** vite comes with vitest (a dev dependency of packages/protocol); resolve it from there, not from the repo root. */
const loadVite = () => {
  const fromProtocol = createRequire(join(protocolDir, 'package.json'));
  return createRequire(fromProtocol.resolve('vitest/package.json'))('vite');
};

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const fixturePath = (version) => join(fixtureDir, `${version}.json`);

/** Loads `modules` from a source tree (`dir` has packages/protocol/src) and returns the snapshot made by the CURRENT compat-snapshot code. */
async function snapshotFromTree(dir, version, current) {
  const { createServer } = loadVite();
  // The tag's protocol package needs zod; link this repo's.
  const nm = join(dir, 'packages', 'protocol', 'node_modules');
  if (!existsSync(nm)) symlinkSync(join(protocolDir, 'node_modules'), nm, 'dir');
  const server = await createServer({
    root: dir, appType: 'custom', logLevel: 'error', configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { conditions }, ssr: { resolve: { conditions }, noExternal: [/^(?!zod)/] },
  });
  try {
    const src = join(dir, 'packages', 'protocol', 'src');
    const schemas = await server.ssrLoadModule(join(src, 'schemas', 'index.ts'));
    const config = await server.ssrLoadModule(join(src, 'config.ts'));
    const phone = config.PHONE_REMOTE;
    return current.snapshotOf({
      version, protocol: config.PROTOCOL_VERSION,
      phoneMethods: phone ? [...phone.methods] : [], phoneEvents: phone ? [...phone.events] : [],
      methods: schemas.methods, events: schemas.events,
    });
  } finally { await server.close(); }
}

/** The compat-snapshot module of THIS tree (a tag predates it), loaded the same way. */
async function loadCurrentLib() {
  const { createServer } = loadVite();
  const server = await createServer({
    root: protocolDir, appType: 'custom', logLevel: 'error', configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { conditions }, ssr: { resolve: { conditions }, noExternal: [/^(?!zod)/] },
  });
  const lib = await server.ssrLoadModule(join(protocolDir, 'src', 'compat-snapshot.ts'));
  const cfg = await server.ssrLoadModule(join(protocolDir, 'src', 'config-compat.ts'));
  const config = await server.ssrLoadModule(join(protocolDir, 'src', 'config.ts'));
  const schemas = await server.ssrLoadModule(join(protocolDir, 'src', 'schemas', 'index.ts'));
  return { lib, cfg, config, schemas, close: () => server.close() };
}

async function recordTag(version, current, { force = false } = {}) {
  const file = fixturePath(version);
  if (existsSync(file) && !force) return 'exists';
  const tag = `v${version}`;
  const tmp = mkdtempSync(join(tmpdir(), 'idx-compat-'));
  try {
    execFileSync('sh', ['-c', `git archive ${tag} packages/protocol/src | tar -x -C "${tmp}"`], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    const snap = await snapshotFromTree(tmp, version, current.lib);
    mkdirSync(fixtureDir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(snap, null, 1)}\n`);
    return `${Object.keys(snap.methods).length} methods, ${Object.keys(snap.events).length} events`;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const versionsOf = () => readdirSync(fixtureDir).filter((f) => /^\d+\.\d+\.\d+\.json$/.test(f)).map((f) => f.slice(0, -5));
const cmp = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

const args = process.argv.slice(2);
const current = await loadCurrentLib();
let code = 0;
try {
  if (args[0] === '--record') {
    const version = args[1];
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('usage: --record <x.y.z>');
    console.log(`v${version}: ${await recordTag(version, current, { force: args.includes('--force') })}`);
  } else if (args[0] === '--backfill') {
    const [from, to] = [args[1], args[2]];
    if (!from || !to) throw new Error('usage: --backfill <from> <to>');
    const tags = git('tag', '--list', 'v*').split('\n').map((t) => t.replace(/^v/, '')).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && cmp(v, from) >= 0 && cmp(v, to) <= 0).sort(cmp);
    for (const v of tags) console.log(`v${v}: ${await recordTag(v, current)}`);
  } else if (args[0] === '--tree') {
    const snap = current.lib.snapshotOf({
      version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, protocol: current.config.PROTOCOL_VERSION,
      phoneMethods: current.config.PHONE_REMOTE.methods, phoneEvents: current.config.PHONE_REMOTE.events, methods: current.schemas.methods, events: current.schemas.events,
    });
    process.stdout.write(`${JSON.stringify(snap, null, 1)}\n`);
  } else if (args[0] === '--check') {
    const versions = versionsOf().filter((v) => current.cfg.isReleasedVersion(v)).sort(cmp);
    const newest = versions.at(-1);
    if (!newest) throw new Error('no recorded snapshots: run --backfill');
    const old = JSON.parse(readFileSync(fixturePath(newest), 'utf8'));
    const snap = current.lib.snapshotOf({
      version: old.version, protocol: current.config.PROTOCOL_VERSION,
      phoneMethods: current.config.PHONE_REMOTE.methods, phoneEvents: current.config.PHONE_REMOTE.events, methods: current.schemas.methods, events: current.schemas.events,
    });
    const problems = current.lib.snapshotDiff(old, snap);
    for (const p of problems) console.error(`compat: ${current.cfg.COMPAT_CONTRACT.copy.problem(p.key, p.message)}`);
    if (problems.length > 0) { console.error(`compat: ${problems.length} break(s) against v${newest}. ${current.cfg.COMPAT_CONTRACT.copy.fix}`); code = 1; }
    else console.log(`compat: the phone protocol is compatible with v${newest} (${old.phoneMethods.length} methods, ${old.phoneEvents.length} events)`);
  } else {
    console.error('usage: snapshot.mjs --record <x.y.z> | --backfill <from> <to> | --tree | --check');
    code = 2;
  }
} catch (err) {
  console.error(`compat: ${err instanceof Error ? err.message : String(err)}`);
  code = 1;
} finally {
  await current.close();
}
process.exit(code);
