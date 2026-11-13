import { ROLLBACK } from '@idx/protocol/config-desktop';
import { isReleasedVersion } from '@idx/protocol/config-compat';
import type { RollbackInfo, RollbackRelease, RollbackRestore } from '../../shared/bridge';
import { isNewerVersion } from './updater';

/**
 * IDX-708 rollback kit, the pure half: read the release feed the updater already uses (GitHub provider =
 * `<base>/<owner>/<repo>/releases.atom`, then the tag's `latest-mac.yml`), pick the previous release, and decide whether
 * going back needs the database restored first. No Electron, no network: `fetchText` is injected (tests use a fake feed).
 */

export interface FeedRef { base: string; owner: string; repo: string }
export const defaultFeed = (): FeedRef => ({ base: ROLLBACK.feed.base, owner: ROLLBACK.feed.owner, repo: ROLLBACK.feed.repo });
export const repoUrl = (f: FeedRef): string => `${f.base.replace(/\/+$/, '')}/${f.owner}/${f.repo}`;
export const downloadBaseOf = (f: FeedRef, tag: string): string => `${repoUrl(f)}/releases/download/${encodeURIComponent(tag)}/`;

const VERSION = /^\d+\.\d+\.\d+$/;

/** Release tags from the feed's Atom list (published releases only; drafts are never in it). Newest first as listed. */
export function parseReleasesAtom(xml: string): Array<{ tag: string; version: string; updated: string | null }> {
  const out: Array<{ tag: string; version: string; updated: string | null }> = [];
  for (const entry of xml.split(/<entry\b/).slice(1)) {
    const link = /\/releases\/tag\/([^"'<>\s/]+)/.exec(entry);
    if (!link?.[1]) continue;
    const tag = decodeURIComponent(link[1]);
    const version = tag.replace(/^v/, '');
    if (!VERSION.test(version)) continue; // pre-releases ("0.2.0-beta") and odd tags are never rollback targets
    const updated = /<updated>([^<]+)<\/updated>/.exec(entry)?.[1]?.trim() ?? null;
    out.push({ tag, version, updated });
  }
  return out;
}

/** The fields of a `latest-mac.yml` we need (electron-builder writes a flat, simple YAML). */
export function parseLatestMacYml(text: string): { version: string | null; releaseDate: string | null; files: string[] } {
  const field = (k: string): string | null => {
    const m = new RegExp(`^${k}:\\s*['"]?([^'"\\n]+?)['"]?\\s*$`, 'm').exec(text);
    return m?.[1] ?? null;
  };
  const files = [...text.matchAll(/^\s*-\s*url:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((m) => m[1]!).filter(Boolean);
  return { version: field('version'), releaseDate: field('releaseDate'), files };
}

/** The newest published release older than `current` and not older than `ROLLBACK.minTarget`. A tagged build that was never published is not offered. */
export function pickPrevious<T extends { version: string }>(list: readonly T[], current: string): T | null {
  const older = list.filter((r) => isReleasedVersion(r.version) && isNewerVersion(current, r.version) && !isNewerVersion(ROLLBACK.minTarget, r.version));
  older.sort((a, b) => (isNewerVersion(a.version, b.version) ? -1 : isNewerVersion(b.version, a.version) ? 1 : 0));
  return older[0] ?? null;
}

export type FetchText = (url: string) => Promise<string>;

/** The previous release with its download files, or null when the feed lists none. Throws when the feed cannot be read. */
export async function findPreviousRelease(feed: FeedRef, current: string, fetchText: FetchText): Promise<RollbackRelease | null> {
  const atom = await fetchText(`${repoUrl(feed)}/${ROLLBACK.feed.atom}`);
  const prev = pickPrevious(parseReleasesAtom(atom), current);
  if (!prev) return null;
  const base = downloadBaseOf(feed, prev.tag);
  const yml = parseLatestMacYml(await fetchText(`${base}${ROLLBACK.feed.yml}`));
  if (yml.version !== prev.version) throw new Error(`the feed for ${prev.tag} describes version ${yml.version ?? 'none'}`);
  const pick = (re: RegExp): string | null => {
    const name = yml.files.find((f) => re.test(f) && /arm64/.test(f)) ?? yml.files.find((f) => re.test(f));
    return name ? new URL(name, base).toString() : null;
  };
  return { version: prev.version, tag: prev.tag, date: (yml.releaseDate ?? prev.updated)?.split("T")[0] ?? null, downloadBase: base, zipUrl: pick(/\.zip$/), dmgUrl: pick(/\.dmg$/) };
}

/** The backup a target can open: the newest usable one with the target's schema (normally the one taken right before the migration). */
export function pickBackup<B extends { name: string; createdAt: number; schema: number | null; usable: boolean }>(backups: readonly B[], schema: number): B | null {
  return [...backups].filter((b) => b.usable && b.schema === schema).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/**
 * Does the target open today's file? An older build refuses a newer schema (measured 31 Oct 2026: v0.1.55, schema 28,
 * on a v29 file: preflight "newer", openDatabase throws), so a lower target schema needs the matching backup put back.
 */
export function decideRestore(o: { currentSchema: number | null; targetSchema: number | null; backups: ReadonlyArray<{ name: string; createdAt: number; schema: number | null; usable: boolean }> }): RollbackRestore {
  if (o.currentSchema === null || o.targetSchema === null) return { kind: 'unknown' };
  if (o.targetSchema >= o.currentSchema) return { kind: 'none' };
  const b = pickBackup(o.backups, o.targetSchema);
  return b ? { kind: 'required', backup: { name: b.name, createdAt: b.createdAt, schema: o.targetSchema } } : { kind: 'no-backup' };
}

/** The target's schema: what this Mac recorded when it ran that version, else the frozen table of shipped releases. */
export function schemaOf(version: string, recorded: Readonly<Record<string, number>>): number | null {
  return recorded[version] ?? ROLLBACK.knownSchemas[version] ?? null;
}

/** Whether the confirm may offer to go ahead (a restore that cannot be done, or an unknown format, never is). */
export const canProceed = (info: RollbackInfo): boolean => info.state === 'ready' && (info.restore.kind === 'none' || info.restore.kind === 'required');
