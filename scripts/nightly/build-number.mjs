// IDX-1630: the day's build number for a Nightly build, and the fields a manifest record carries so the app can name the build
// ("Nightly 3 Dec · build 4"). Additive: an older app ignores the new fields, a newer app reads a record without them as an old build.
// The update decision still compares commits, never these numbers.

/** The local calendar day of an ISO time, as YYYY-MM-DD. */
export function localDay(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * The build number of the day for a build made at `iso`: one more than the highest number already given on that local day by the
 * counter, the installed build, the staged build or the previous one. Starts at 1 on a new day (also after a clock change).
 */
export function nextBuildOfDay(manifest, iso) {
  const day = localDay(iso);
  let top = 0;
  const seen = (date, n) => { if (date === day && Number.isInteger(n) && n > top) top = n; };
  seen(manifest?.buildDay?.date, manifest?.buildDay?.n);
  for (const r of [manifest, manifest?.staged, manifest?.previous]) if (r?.builtAt && Number.isInteger(r.buildOfDay)) seen(localDay(r.builtAt), r.buildOfDay);
  return { day, n: top + 1 };
}

/** The part of a build record that a manifest keeps (installed, staged or previous). Undefined fields are left out. */
export function buildRef(r) {
  const out = { sha: r.sha, builtAt: r.builtAt };
  if (r.prs) out.prs = r.prs;
  if (Number.isInteger(r.buildOfDay)) out.buildOfDay = r.buildOfDay;
  if (typeof r.baseVersion === 'string') out.baseVersion = r.baseVersion;
  return out;
}
