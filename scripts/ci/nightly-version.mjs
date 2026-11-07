/** Semver the nightly app and its GitHub tag share. electron-updater only selects a prerelease whose identifier matches the channel (`nightly`), and a prerelease of the same patch is older than the stable version, so the patch is one ahead. */
export function nightlyVersion(base, stamp) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(base).trim());
  if (!match) throw new Error(`nightly version needs a plain x.y.z, got ${base}`);
  if (!/^\d{8}$/.test(String(stamp))) throw new Error(`nightly stamp needs YYYYMMDD, got ${stamp}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}-nightly.${stamp}`;
}

const isMain = process.argv[1] && process.argv[1].endsWith('nightly-version.mjs');
if (isMain) {
  const [base, stamp] = process.argv.slice(2);
  process.stdout.write(`${nightlyVersion(base, stamp)}\n`);
}
