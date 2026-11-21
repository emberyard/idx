import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Release step: notarize + staple the (already Developer-ID-signed, `dmg.sign`) DMG, then bring every file that
 * describes it back in line. electron-builder notarizes only the .app inside; a stapled DMG changes bytes, so its
 * .blockmap and the dmg entry (sha512/size) in latest-mac.yml must be regenerated, or they describe a file that no
 * longer exists. Runs after `electron-builder --publish never` and before anything is uploaded.
 * Usage: node scripts/finalize-dmg.ts [releaseDir]
 * Credentials (env): an App Store Connect API key (APPLE_API_KEY = path to the .p8, APPLE_API_KEY_ID, APPLE_API_ISSUER), or
 * APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID. The API key wins when both are set (IDX-1282: local release).
 */

/** The notarytool credential arguments for this environment. Pure; throws when neither credential set is complete. */
export function notaryAuthArgs(env: Record<string, string | undefined>): string[] {
  const { APPLE_API_KEY: key, APPLE_API_KEY_ID: keyId, APPLE_API_ISSUER: issuer } = env;
  if (key || keyId || issuer) {
    if (!key || !keyId || !issuer) throw new Error('APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER must all be set');
    return ['--key', key, '--key-id', keyId, '--issuer', issuer];
  }
  const { APPLE_ID: id, APPLE_APP_SPECIFIC_PASSWORD: password, APPLE_TEAM_ID: team } = env;
  if (!id || !password || !team) throw new Error('no notarization credentials: set the APPLE_API_* trio, or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID');
  return ['--apple-id', id, '--password', password, '--team-id', team];
}

export interface FileDigest {
  sha512: string;
  size: number;
}

/** Rewrites the `sha512` / `size` of the latest-mac.yml `files:` entry whose `url` is `fileName`. Throws if absent. */
export function patchLatestYml(yml: string, fileName: string, digest: FileDigest): string {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => /^\s*-?\s*url:/.test(l) && l.split('url:')[1]?.trim() === fileName);
  if (at < 0) throw new Error(`latest-mac.yml has no files entry for ${fileName}`);
  // The entry runs from its `- url:` line until the next `- url:` or a top-level key.
  let end = at + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end]!) && !/^\s*-\s*url:/.test(lines[end]!)) end += 1;
  let sha = false;
  let size = false;
  for (let i = at; i < end; i += 1) {
    const l = lines[i]!;
    if (/^\s*sha512:/.test(l)) {
      lines[i] = l.replace(/sha512:.*/, `sha512: ${digest.sha512}`);
      sha = true;
    } else if (/^\s*size:/.test(l)) {
      lines[i] = l.replace(/size:.*/, `size: ${digest.size}`);
      size = true;
    }
  }
  if (!sha || !size) throw new Error(`latest-mac.yml entry for ${fileName} lacks sha512/size`);
  return lines.join('\n');
}

function run(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
}

async function main(): Promise<void> {
  const dir = process.argv[2] ?? 'release';
  const dmgs = readdirSync(dir).filter((f) => f.endsWith('.dmg'));
  if (dmgs.length !== 1) throw new Error(`expected exactly one .dmg in ${dir}, found ${dmgs.length}`);
  const dmg = join(dir, dmgs[0]!);

  console.log(`[finalize-dmg] signature check: ${dmg}`);
  run('codesign', ['--verify', '--verbose=2', dmg]);

  console.log('[finalize-dmg] notarizing (notarytool submit --wait)');
  const out = run('xcrun', [
    'notarytool', 'submit', dmg,
    ...notaryAuthArgs(process.env),
    '--wait', '--timeout', '40m', '--output-format', 'json',
  ]);
  const result = JSON.parse(out) as { id?: string; status?: string };
  console.log(`[finalize-dmg] notarization ${result.id}: ${result.status}`);
  if (result.status !== 'Accepted') {
    if (result.id) {
      try {
        console.log(run('xcrun', ['notarytool', 'log', result.id, ...notaryAuthArgs(process.env)]));
      } catch { /* the status above is already the failure */ }
    }
    throw new Error(`DMG notarization was not accepted (status: ${result.status})`);
  }

  console.log('[finalize-dmg] stapling');
  run('xcrun', ['stapler', 'staple', dmg]);
  console.log(run('xcrun', ['stapler', 'validate', dmg]).trim());

  // The bytes changed: rebuild the blockmap exactly the way electron-builder does (app-builder-lib, gzip) and
  // re-point latest-mac.yml at the final file.
  const req = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  const blockmap = req('app-builder-lib/out/targets/blockmap/blockmap') as {
    buildBlockMap(file: string, format: 'gzip' | 'deflate', out?: string): Promise<FileDigest & { blockMapSize?: number }>;
  };
  const digest = await blockmap.buildBlockMap(dmg, 'gzip', `${dmg}.blockmap`);
  console.log(`[finalize-dmg] blockmap rebuilt: sha512=${digest.sha512.slice(0, 16)}... size=${digest.size}`);

  const ymlPath = join(dir, 'latest-mac.yml');
  writeFileSync(ymlPath, patchLatestYml(readFileSync(ymlPath, 'utf8'), basename(dmg), digest));
  console.log(`[finalize-dmg] ${ymlPath} updated for ${basename(dmg)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e: unknown) => {
    console.error(`[finalize-dmg] FAILED: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
