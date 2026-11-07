/** The channel file must name the same version the app was packaged with. A mismatch makes the updater skip the build. */
export function feedVersion(text) {
  const match = /^version:\s*(\S+)\s*$/m.exec(String(text));
  if (!match) throw new Error('channel file has no version');
  return match[1];
}

export function assertFeedVersion(text, expected) {
  const got = feedVersion(text);
  if (got !== expected) throw new Error(`channel file version ${got} is not ${expected}`);
}

const isMain = process.argv[1] && process.argv[1].endsWith('check-nightly-feed.mjs');
if (isMain) {
  const { readFileSync } = await import('node:fs');
  const [file, expected] = process.argv.slice(2);
  assertFeedVersion(readFileSync(file, 'utf8'), expected);
}
