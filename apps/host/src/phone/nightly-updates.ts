import { createSign, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve, sep } from 'node:path';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_UPDATES, pickPhoneBundle, type PhoneBundleManifest, type PhoneUpdateExtra } from '@idx/protocol/config-phone-updates';
import type { StoredDevice } from './phone-store.js';

/**
 * IDX-1113: the Nightly host serves the IDX Nightly iPhone app's newest JavaScript bundle over the expo-updates protocol 1
 * (docs.expo.dev/technical-specs/expo-updates-1, read 21 Nov 2026; reference: github.com/expo/custom-expo-updates-server).
 *
 * Only when the Nightly desktop app started this host with `PHONE_UPDATES.env` (a prod or dev host has no such routes),
 * only to a paired device (its update key = the stored hash of its token), and only behind the gateway's Host and Funnel
 * checks. Every manifest and directive is signed with the Mac's Nightly key; the app holds the certificate and refuses
 * anything else. A bundle is served only if its runtime version equals the app binary's and this Mac speaks its protocol.
 */
export interface NightlyUpdateDeps {
  /** The Nightly channel folder (bundles in `<dir>/phone/<sha>/`). */
  dir: string;
  /** The signing key (PEM). Read per request so a key made after start is used; null = not set up. */
  privateKey: () => string | null;
  findByKey: (key: string | null) => StoredDevice | null;
  /** This Mac's protocol range (tests override). */
  protocol?: { current: number; min: number };
  log: (msg: string) => void;
}

const S = { ...PHONE_REMOTE.http, ...PHONE_UPDATES.http };

const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? undefined : v;
};

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

/** Every bundle folder with a readable manifest (a damaged one is skipped, never served). */
export function listPhoneBundles(dir: string): Array<{ path: string; manifest: PhoneBundleManifest }> {
  const phone = join(dir, PHONE_UPDATES.phoneDir);
  if (!existsSync(phone)) return [];
  const out: Array<{ path: string; manifest: PhoneBundleManifest }> = [];
  for (const name of readdirSync(phone)) {
    if (name.includes('.partial-')) continue;
    const p = join(phone, name);
    try {
      const m = JSON.parse(readFileSync(join(p, PHONE_UPDATES.bundleManifest), 'utf8')) as PhoneBundleManifest;
      if (m.schema === 1 && typeof m.id === 'string' && typeof m.runtimeVersion === 'string' && Number.isInteger(m.protocolVersion) && m.launchAsset?.file) out.push({ path: p, manifest: m });
    } catch { /* not a bundle folder */ }
  }
  return out;
}

/** The expo-updates manifest for a bundle. Asset URLs are relative to the request's own origin (the name the phone used). */
export function expoManifest(b: { path: string; manifest: PhoneBundleManifest }, origin: string): Record<string, unknown> {
  const m = b.manifest;
  const folder = b.path.split(sep).pop()!;
  const asset = (a: PhoneBundleManifest['launchAsset']) => ({
    hash: a.hash,
    key: a.key,
    contentType: a.contentType,
    ...(a.fileExtension ? { fileExtension: a.fileExtension } : {}),
    url: `${origin}${PHONE_UPDATES.assetsPath}${encodeURIComponent(folder)}/${a.file.split('/').map(encodeURIComponent).join('/')}`,
  });
  const idx: PhoneUpdateExtra = { sha: m.sha, short: m.short, builtAt: m.builtAt, protocolVersion: m.protocolVersion, changes: m.changes };
  return {
    id: m.id,
    createdAt: m.builtAt,
    runtimeVersion: m.runtimeVersion,
    launchAsset: asset(m.launchAsset),
    assets: m.assets.map(asset),
    metadata: {},
    extra: { idx },
  };
}

/** `sig="…", keyid="…"`: an SFV dictionary of strings (base64 never needs escaping). */
export function signatureHeader(body: string, privateKey: string): string {
  const s = createSign('RSA-SHA256');
  s.update(body, 'utf8');
  s.end();
  return `sig="${s.sign(privateKey, 'base64')}", keyid="${PHONE_UPDATES.keyId}"`;
}

/** One multipart/mixed part per [name, body, signed]; bodies are JSON. The manifest and directives are signed. */
function multipart(res: ServerResponse, parts: Array<[string, string, boolean]>, key: string): void {
  const boundary = `idx-${randomBytes(PHONE_UPDATES.boundaryBytes).toString('hex')}`;
  const chunks = parts.map(([name, body, signed]) => [
    `--${boundary}`,
    `Content-Disposition: form-data; name="${name}"`,
    'Content-Type: application/json; charset=utf-8',
    ...(signed ? [`expo-signature: ${signatureHeader(body, key)}`] : []),
    '',
    body,
  ].join('\r\n'));
  const payload = `${chunks.join('\r\n')}\r\n--${boundary}--\r\n`;
  res.statusCode = S.ok;
  res.setHeader('expo-protocol-version', '1');
  res.setHeader('expo-sfv-version', '0');
  res.setHeader('Cache-Control', 'private, max-age=0');
  res.setHeader('Content-Type', `multipart/mixed; boundary=${boundary}`);
  res.end(payload);
}

/**
 * Handles `PHONE_UPDATES.routePrefix`. Returns false when the route is not this module's (the gateway goes on).
 * `origin` is how the phone reached this Mac (scheme and the checked Host).
 */
export function handleNightlyUpdate(req: IncomingMessage, res: ServerResponse, pathname: string, origin: string, deps: NightlyUpdateDeps): boolean {
  if (!pathname.startsWith(PHONE_UPDATES.routePrefix)) return false;
  if (req.method !== 'GET') { json(res, S.methodNotAllowed, { error: 'GET only' }); return true; }
  const device = deps.findByKey(header(req, PHONE_UPDATES.keyHeader) ?? null);
  if (!device) { json(res, S.unauthorized, { error: 'not paired' }); return true; }

  if (pathname === PHONE_UPDATES.manifestPath) {
    if (header(req, 'expo-protocol-version') !== '1') { json(res, S.notAcceptable, { error: 'expo-updates protocol 1 only' }); return true; }
    if (header(req, 'expo-platform') !== 'ios') { json(res, S.badRequest, { error: 'ios only' }); return true; }
    const runtime = header(req, 'expo-runtime-version');
    if (!runtime) { json(res, S.badRequest, { error: 'no runtime version' }); return true; }
    const key = deps.privateKey();
    if (!key) { json(res, S.unavailable, { error: 'no signing key on this Mac (run apps/mobile/scripts/nightly-keys.mjs)' }); return true; }
    const all = listPhoneBundles(deps.dir);
    const pick = pickPhoneBundle(all.map((b) => b.manifest), runtime, deps.protocol ?? PHONE_COMPAT.protocol);
    const chosen = pick ? all.find((b) => b.manifest === pick) ?? null : null;
    if (!chosen || header(req, 'expo-current-update-id') === chosen.manifest.id) {
      const why = !chosen ? (all.some((b) => b.manifest.runtimeVersion === runtime) ? 'protocol' : 'runtime') : 'current';
      deps.log(`nightly phone update: none for ${device.id} (${why})`);
      multipart(res, [['directive', JSON.stringify({ type: 'noUpdateAvailable' }), true]], key);
      return true;
    }
    deps.log(`nightly phone update: offer ${chosen.manifest.short} to ${device.id}`);
    const manifest = expoManifest(chosen, origin) as { launchAsset: { key: string }; assets: Array<{ key: string }> };
    // The asset downloads carry the same update key (expo-updates sends `assetRequestHeaders` with each asset request).
    const assetKey = { [PHONE_UPDATES.keyHeader]: header(req, PHONE_UPDATES.keyHeader)! };
    const assetRequestHeaders = Object.fromEntries([manifest.launchAsset, ...manifest.assets].map((a) => [a.key, assetKey]));
    multipart(res, [['manifest', JSON.stringify(manifest), true], ['extensions', JSON.stringify({ assetRequestHeaders }), false]], key);
    return true;
  }

  if (pathname.startsWith(PHONE_UPDATES.assetsPath)) {
    let rel: string;
    try { rel = decodeURIComponent(pathname.slice(PHONE_UPDATES.assetsPath.length)); } catch { json(res, S.badRequest, { error: 'bad path' }); return true; }
    const root = resolve(deps.dir, PHONE_UPDATES.phoneDir);
    const file = resolve(root, rel);
    // Only files a bundle manifest lists: nothing else in the folder (and nothing outside it) is ever served.
    const [folder, ...rest] = rel.split('/');
    const inner = rest.join('/');
    const listed = folder && !folder.includes('.partial-') ? listPhoneBundles(deps.dir).find((b) => b.path === join(root, folder)) : undefined;
    const entry = listed ? [listed.manifest.launchAsset, ...listed.manifest.assets].find((a) => a.file === inner) : undefined;
    if (!file.startsWith(root + sep) || !entry || !existsSync(file)) { json(res, S.notFound, { error: 'no such file' }); return true; }
    const size = statSync(file).size;
    if (size > PHONE_UPDATES.maxAssetBytes) { json(res, S.tooLarge, { error: 'too large' }); return true; }
    res.statusCode = S.ok;
    res.setHeader('Content-Type', entry.contentType);
    res.setHeader('Content-Length', String(size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return true;
  }
  json(res, S.notFound, { error: 'no such route' });
  return true;
}

