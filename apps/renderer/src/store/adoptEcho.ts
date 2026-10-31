// Ticket 569: a window state that MAIN or the host pushed (window.changed, windowState) must not be written straight back.
// The renderer persists every change of its tab strip; echoing a pushed state returns a possibly stale copy to main, which
// then drops a tab opened a moment later (main saves tab changes at once since ticket 431, so two quick changes broadcast twice).
// The store subscriber runs synchronously inside `set`, so a plain flag around the adopting `set` is exact.
let adopting = false;

/** Runs `fn` (the `set` that applies a pushed window state); the persisting subscriber sees `isAdopting()` while it runs. */
export function adoptFromMain<T>(fn: () => T): T {
  adopting = true;
  try { return fn(); } finally { adopting = false; }
}

export const isAdopting = (): boolean => adopting;

/**
 * ticket 731: sequence numbers on window-state pushes. Main numbers every push (`seq`) and says which of this window's own changes it had
 * already applied when it made the state (`rev`). A push whose `seq` is not newer than one already received is a duplicate or arrived
 * out of order; a push whose `rev` is older than the newest change this window already sent was made before main saw that change:
 * it is a late echo of an older state (it would flash the project just left after a Back/Forward switch). Both are dropped. Main
 * sends the merged state again when a change was made before this window had seen its latest push, so nothing is lost.
 * (ticket 715 only kept such echoes out of the Back/Forward trail; this keeps them out of the window.)
 */
let revCounter = Date.now(); // a reload starts above any number an earlier page of this window used
let sentRev = 0;
let seenSeq = 0;

/** The number for the next change this window sends to main. */
export function nextWindowRev(): number {
  revCounter = Math.max(revCounter + 1, Date.now());
  sentRev = revCounter;
  return revCounter;
}
/** A send that main refused: later pushes are no longer "older than a change main never applied". */
export function windowRevFailed(rev: number): void { if (sentRev === rev) sentRev = 0; }
/** The newest push number this window has received (sent with each change so main knows what it has seen). */
export const seenWindowSeq = (): number => seenSeq;
/** The state main handed over at start: pushes numbered at or below it are older. */
export function noteWindowSeq(seq: number | undefined): void { if (seq !== undefined && seq > seenSeq) seenSeq = seq; }

/** True when a pushed window state should be applied; records its number either way. */
export function acceptWindowPush(p: { seq?: number | undefined; rev?: number | undefined }): boolean {
  if (p.seq !== undefined) {
    if (p.seq <= seenSeq) return false;
    seenSeq = p.seq;
  }
  return p.rev === undefined || p.rev >= sentRev;
}

/**
 * IDX-576: the last strip this window sent to main, or adopted from a push that matched it.
 * A host `window.changed` carries no sequence number. One saved before a project switch can arrive after it and
 * put the project just left back in front. An echo is applied only when it is that snapshot (or nothing has been sent yet,
 * so the first restore still comes from the host). A newer local switch is kept.
 */
let latestWindowKey = '';

export function windowSnapshotKey(projectIds: readonly string[], activeProjectId: string | null): string {
  return JSON.stringify({ projectIds: [...projectIds], activeProjectId });
}

export function noteWindowSnapshot(projectIds: readonly string[], activeProjectId: string | null): void {
  latestWindowKey = windowSnapshotKey(projectIds, activeProjectId);
}

/** True when a host echo of this window should replace the strip. */
export function shouldAdoptWindowEcho(projectIds: readonly string[], activeProjectId: string | null): boolean {
  if (latestWindowKey === '') return true;
  return latestWindowKey === windowSnapshotKey(projectIds, activeProjectId);
}

/** Tests only. */
export function resetWindowEcho(): void { revCounter = Date.now(); sentRev = 0; seenSeq = 0; latestWindowKey = ''; }
