#!/usr/bin/env node
// IDX-1113: build the IDX Nightly iPhone app's JavaScript bundle for the Nightly desktop host to serve over the air.
// Called by the desktop Nightly update step after its build, from the same dev checkout, so both halves move together:
//
//   node apps/mobile/scripts/nightly-bundle.mjs --out ~/Library/Caches/idx-nightly/phone/<sha>/ [--changes <json file>]
//
// Metro export only (no Xcode, about a minute). Writes the files and bundle-manifest.json (PhoneBundleManifest): sha,
// built time, the protocol version the bundle speaks, the runtime version (native fingerprint: an update only reaches an
// app binary with the same native code), and file hashes. No secrets: the host signs the manifest when it serves it.
// Keeps the newest PHONE_UPDATES.keep bundle folders next to --out and removes older ones.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '../..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const outArg = opt('--out');
if (!outArg) { console.error('usage: nightly-bundle.mjs --out <dir> [--changes <json>]'); process.exit(2); }
const out = resolve(outArg);
const log = (m) => console.log(`[nightly-bundle] ${m}`);
const t0 = Date.now();

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const sha = process.env.IDX_NIGHTLY_SHA ?? git('rev-parse', 'HEAD');
const short = sha.slice(0, 9);
const builtAt = new Date().toISOString();
const protocolVersion = Number(/protocol:\s*\{\s*current:\s*(\d+)/.exec(readFileSync(join(root, 'packages/protocol/src/config-compat.ts'), 'utf8'))?.[1]);
if (!Number.isInteger(protocolVersion)) { console.error('could not read PHONE_COMPAT.protocol.current'); process.exit(1); }
const changesFile = opt('--changes');
const changes = changesFile && existsSync(changesFile) ? JSON.parse(readFileSync(changesFile, 'utf8')).filter((c) => Number.isInteger(c?.number) && typeof c?.title === 'string').slice(0, 40) : [];

const baseEnv = { ...process.env, IDX_PHONE_VARIANT: 'nightly', CI: '1' };
delete baseEnv.IDX_NIGHTLY_RUNTIME;
/** The native fingerprint of the Nightly app as configured now (same call the binary build makes). */
const runtimeVersion = JSON.parse(execFileSync(process.execPath, [join(app, 'node_modules/expo-updates/bin/cli.js'), 'runtimeversion:resolve', '--platform', 'ios'], { cwd: app, env: baseEnv, encoding: 'utf8' })).runtimeVersion;
if (!runtimeVersion) { console.error('no runtime version (is expo-updates configured for Nightly? run scripts/nightly-keys.mjs first)'); process.exit(1); }

const tmp = mkdtempSync(join(tmpdir(), 'idx-nightly-bundle-'));
const env = { ...baseEnv, IDX_NIGHTLY_RUNTIME: runtimeVersion, EXPO_PUBLIC_IDX_VARIANT: 'nightly', EXPO_PUBLIC_IDX_SHA: sha, EXPO_PUBLIC_IDX_BUILT_AT: builtAt };
log(`expo export ios (sha ${short}, runtime ${runtimeVersion.slice(0, 12)}, protocol ${protocolVersion})`);
execFileSync('npx', ['expo', 'export', '--platform', 'ios', '--output-dir', tmp], { cwd: app, env, stdio: ['ignore', 'inherit', 'inherit'] });

const meta = JSON.parse(readFileSync(join(tmp, 'metadata.json'), 'utf8')).fileMetadata.ios;
const b64url = (buf) => createHash('sha256').update(buf).digest('base64url');
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', svg: 'image/svg+xml', json: 'application/json' };
const describe = (file, ext, launch) => {
  const buf = readFileSync(join(tmp, file));
  return {
    file,
    hash: b64url(buf),
    key: createHash('md5').update(buf).digest('hex'),
    contentType: launch ? 'application/javascript' : TYPES[ext] ?? 'application/octet-stream',
    ...(launch ? {} : { fileExtension: `.${ext}` }),
  };
};
const launchAsset = describe(meta.bundle, 'bundle', true);
const assets = meta.assets.map((a) => describe(a.path, a.ext, false));
const idHex = createHash('sha256').update(`${runtimeVersion}:${launchAsset.hash}:${assets.map((a) => a.hash).join(',')}`).digest('hex');
const id = `${idHex.slice(0, 8)}-${idHex.slice(8, 12)}-4${idHex.slice(13, 16)}-8${idHex.slice(17, 20)}-${idHex.slice(20, 32)}`;
const manifest = { schema: 1, id, sha, short, builtAt, protocolVersion, runtimeVersion, changes, launchAsset, assets };

// Publish atomically: files first into a sibling folder, then one rename, so the host never sees half a bundle.
mkdirSync(dirname(out), { recursive: true });
const staging = `${out}.partial-${process.pid}`;
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
for (const f of [launchAsset, ...assets]) {
  mkdirSync(dirname(join(staging, f.file)), { recursive: true });
  cpSync(join(tmp, f.file), join(staging, f.file));
}
writeFileSync(join(staging, 'bundle-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
if (existsSync(out)) rmSync(out, { recursive: true, force: true });
renameSync(staging, out);
rmSync(tmp, { recursive: true, force: true });

// Keep the newest bundles only.
const KEEP = 5;
const parent = dirname(out);
const dirs = readdirSync(parent).map((n) => join(parent, n)).filter((p) => existsSync(join(p, 'bundle-manifest.json')) && statSync(p).isDirectory())
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
for (const old of dirs.slice(KEEP)) rmSync(old, { recursive: true, force: true });

log(`published ${out} (${assets.length} assets, ${Math.round(statSync(join(out, launchAsset.file)).size / 1024)} KB bundle) in ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(JSON.stringify({ out, id, sha, runtimeVersion, protocolVersion }));
