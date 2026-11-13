import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// IDX-960: the phone app's version is the RELEASE version (apps/desktop/package.json), not a number someone has to remember to edit.
// apps/mobile/app.json and apps/mobile/src/appInfo.ts keep a placeholder in git; apps/mobile/scripts/testflight.sh stamps the release version into
// both (and into the iOS marketing version) for the build and puts the files back afterwards. The build number stays the timestamp.

/** X.Y.Z and nothing else. `$` alone also matches before a trailing newline. */
function isSemver(version) {
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/.exec(version)?.[0] === version;
}

/** Pure: app.json text with expo.version set to `version`. */
export function stampAppJson(text, version) {
  if (!isSemver(version)) throw new Error(`"${version}" is not X.Y.Z`);
  const json = JSON.parse(text);
  json.expo.version = version;
  return `${JSON.stringify(json, null, 2)}\n`;
}

/** Pure: appInfo.ts text with APP_VERSION set to `version`. Throws when the constant is not found. */
export function stampAppInfo(text, version) {
  if (!isSemver(version)) throw new Error(`"${version}" is not X.Y.Z`);
  const re = /(export const APP_VERSION = ')[^']*(')/;
  if (!re.test(text)) throw new Error('APP_VERSION not found in appInfo.ts');
  return text.replace(re, `$1${version}$2`);
}

/** The release version a checkout stands for: apps/desktop/package.json. */
export function releaseVersion(root) {
  const v = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
  if (!isSemver(v)) throw new Error(`apps/desktop version "${v}" is not X.Y.Z`);
  return v;
}

/** Writes the stamp into a checkout (used by testflight.sh on its throwaway build tree). Both texts are built before either file is written. */
export function stampCheckout(root, version = releaseVersion(root)) {
  const aj = join(root, 'apps/mobile/app.json'); const ai = join(root, 'apps/mobile/src/appInfo.ts');
  const nextJson = stampAppJson(readFileSync(aj, 'utf8'), version);
  const nextInfo = stampAppInfo(readFileSync(ai, 'utf8'), version);
  writeFileSync(aj, nextJson);
  writeFileSync(ai, nextInfo);
  return version;
}

// CLI: node phone-version.mjs print            -> the release version
//      node phone-version.mjs stamp [version]  -> stamp app.json + appInfo.ts, print the version
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'print') console.log(releaseVersion(root));
    else if (cmd === 'stamp') console.log(stampCheckout(root, arg));
    else { console.error('usage: phone-version.mjs print | stamp [version]'); process.exit(2); }
  } catch (e) { console.error(`phone-version: ${e.message}`); process.exit(1); }
}
