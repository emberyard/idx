import { BEHIND_MARK, CHANGELOG_SECTIONS, NIGHTLY_CHANNEL, UPDATE_UI, WHATS_NEW, userNoteFor, type ChangelogEntry } from '#config';
import type { UpdateStatus } from '../host/preload';

/** Words that belong in the engineering log, not in the notes a person reads. */
const DEVELOPER_NOTE = /relay socket|--staging|--yes|TestFlight|screen lab|display check|live check|live batch|usage popover|free slots|harness/i;

export function isDeveloperNote(line: string): boolean {
  return DEVELOPER_NOTE.test(line);
}

/** One What's new version, split so a person can see what shipped in the product and what did not. */
export function whatsNewGroups(entry: ChangelogEntry): {
  seeHeadlines: string[];
  seeSections: { key: string; label: string; lines: string[] }[];
  behind: string[];
} {
  const note = userNoteFor(entry.version);
  if (note) {
    // A hand-written note replaces the changelog's lines for this version; the changelog lines go under Behind the scenes.
    const all = [...(entry.headlines ?? []), ...(entry.new ?? []), ...(entry.improved ?? []), ...(entry.fixed ?? []), ...(entry.removed ?? [])];
    return {
      seeHeadlines: [note.summary, ...(note.lines ?? [])],
      seeSections: [],
      behind: [...(entry.behind ?? []), ...all.filter((l) => !l.startsWith(BEHIND_MARK))],
    };
  }
  const behind = [...(entry.behind ?? [])];
  const take = (lines: readonly string[] | undefined): string[] => {
    const see: string[] = [];
    for (const line of lines ?? []) {
      if (line.startsWith(BEHIND_MARK)) behind.push(line.slice(BEHIND_MARK.length));
      else if (isDeveloperNote(line)) behind.push(line);
      else see.push(line);
    }
    return see;
  };
  return {
    seeHeadlines: take(entry.headlines),
    seeSections: CHANGELOG_SECTIONS.map(({ key, label }) => ({ key, label, lines: take(entry[key]) })).filter((s) => s.lines.length > 0),
    behind,
  };
}

export type UpdateTone = 'quiet' | 'busy' | 'ready';

const clock = (ms: number | undefined): string | undefined =>
  ms === undefined ? undefined : new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** ticket 226: the one sentence for an update state. The sidebar footer and Settings ▸ About both read it, so they cannot disagree. */
export function describeUpdate(s: UpdateStatus): { tone: UpdateTone; text: string } {
  switch (s.state) {
    case 'idle': return { tone: 'quiet', text: UPDATE_UI.neverChecked };
    case 'disabled': return { tone: 'quiet', text: UPDATE_UI.disabled };
    case 'checking': return { tone: 'busy', text: UPDATE_UI.checking };
    case 'none': return { tone: 'quiet', text: UPDATE_UI.upToDate(s.version, clock(s.checkedAt)) };
    case 'available': return { tone: 'busy', text: UPDATE_UI.available(s.version, s.replaces) };
    case 'downloading': return { tone: 'busy', text: UPDATE_UI.downloading(s.version, s.percent, s.replaces) };
    // ticket 395: a failed download is quiet (Retry); a failed CHECK has no sentence here: it is `checkFailure`, a note in About only.
    case 'error': return s.version === undefined ? { tone: 'quiet', text: UPDATE_UI.neverChecked } : { tone: 'quiet', text: UPDATE_UI.downloadFailed(s.version, s.message) };
    case 'ready':
      if (s.restartOnly) return { tone: 'ready', text: NIGHTLY_CHANNEL.words.olderBuild };
      if (s.checking) return { tone: 'busy', text: UPDATE_UI.readyChecking(s.version) };
      return s.skipped ? { tone: 'quiet', text: UPDATE_UI.readySkipped(s.version) } : { tone: 'ready', text: UPDATE_UI.ready(s.version) };
  }
}

/**
 * ticket 395: a failed CHECK (no version being downloaded, or a downloaded update whose newer-version check failed) is not an
 * update state to nag about: main retries in the background. Settings ▸ About shows it as a quiet, dismissible note.
 * `key` changes with every new failure, so a dismissed note comes back only for the next one.
 */
export function checkFailure(s: UpdateStatus): { text: string; at: string | undefined; key: string } | undefined {
  const failed = (s.state === 'error' && s.version === undefined) || (s.state === 'ready' && s.error !== undefined);
  if (!failed) return undefined;
  const failedAt = s.state === 'error' || s.state === 'ready' ? s.failedAt : undefined;
  const at = clock(failedAt);
  return { text: UPDATE_UI.checkFailedNote, at: at === undefined ? undefined : UPDATE_UI.checkFailedAt(at), key: String(failedAt ?? 'failed') };
}

/** True when the sidebar footer has something to say: a download in progress or failed, an update found, or a ready one. A failed check is never shown there. */
export function footerShows(s: UpdateStatus): boolean {
  if (s.state === 'available' || s.state === 'downloading') return true;
  if (s.state === 'error') return s.version !== undefined;
  return s.state === 'ready' && !s.skipped && !s.checking;
}
