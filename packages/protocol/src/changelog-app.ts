/**
 * IDX-751: the changelog the app shows. Vite (and Vitest) inline `changelog.d/*.json` here, so the renderer never
 * reads the disk. Plain `node` scripts fold the same files themselves (`scripts/changelog-fragments.mjs`).
 */
import { CHANGELOG as SOURCE, changelogEntry as entryOf, changelogUpTo as upToOf, foldChangelog, type ChangelogEntry, type NamedFragment } from './changelog.js';
import { CHANGELOG_LIMITS } from './config.js';

// One level up from this file: packages/protocol/changelog.d (src and dist are both directly under the package).
const loaded: Record<string, unknown> = import.meta.glob('../changelog.d/*.json', { eager: true, import: 'default' });

function fragmentsFromGlob(mods: Record<string, unknown>): NamedFragment[] {
  return Object.entries(mods).map(([path, fragment]) => ({
    key: (path.split('/').pop() ?? path).replace(/\.json$/, ''),
    fragment: fragment as NamedFragment['fragment'],
  }));
}

/** NEXT (the first entry) with every fragment folded in. Later entries are unchanged. */
export const CHANGELOG: readonly ChangelogEntry[] = foldChangelog(SOURCE, fragmentsFromGlob(loaded), CHANGELOG_LIMITS.maxHeadlines);

export const changelogEntry = (version: string, list: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry | undefined => entryOf(version, list);

export const changelogUpTo = (version: string, list: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry[] => upToOf(version, list);
