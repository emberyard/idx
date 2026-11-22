/**
 * IDX-1334: what a desktop-started host does once its desktop is gone (crashed or killed; a clean quit stops the host itself).
 *
 * Before IDX-1334 the host simply ran on: it had no watch, the full token sat in host.json, and a relaunched desktop adopted it whenever it
 * came back, so running agent turns survived a desktop crash. That stays the goal. The rule:
 * - "Desktop gone" = the host's parent process (the desktop) is gone AND no full-token connection is open (a relaunched desktop that adopted
 *   it connects with the full token, and the phone gateway relays a paired phone the same way, so either one means "not gone").
 * - While the desktop is gone the host keeps running as long as ANY work is live: a chat turn running, an approval or question waiting, a
 *   scheduled run open, a worker or try lane running (they are chats, so a running one is a running turn), or a phone connection. It exits
 *   `graceMs` after the LAST of those ends. Work still running `capMs` after the desktop left is never killed; the host log gets one line per
 *   `capNoteMs` saying it runs without a window.
 * - At once: host.json names another LIVE process (an older build started its own host), or an older desktop knocked (it pinged with the
 *   old-shape token, which only an older build does): it cannot adopt this host, so this host closes the database cleanly and exits, and the
 *   older app's own host starts on its next retry. Running turns are then interrupted, as on any host restart, and can be continued.
 * - A headless host never uses this rule.
 */
export interface OrphanWatchDeps {
  intervalMs: number;
  graceMs: number;
  capMs: number;
  capNoteMs: number;
  /** The parent pid now, and the one at start (the desktop). */
  ppid(): number;
  startPpid: number;
  fullClients(): number;
  /** Live work, in plain words (empty: none). */
  busy(): string[];
  /** An older desktop tried to connect on the full path with the old-shape (bridge) token. */
  oldDesktopKnocked(): boolean;
  /** The pid host.json names now (null: missing or unreadable), and whether a pid is alive. */
  lockPid(): number | null;
  alive(pid: number): boolean;
  selfPid: number;
  now(): number;
  log(message: string): void;
  /** Close the host (the database cleanly) and exit. Called once. */
  stop(reason: string): void;
}

export interface OrphanState { goneSince: number | null; idleSince: number | null; lastNote: number | null }
export const freshOrphanState = (): OrphanState => ({ goneSince: null, idleSince: null, lastNote: null });

/** One look. Returns a reason to stop, a line for the log, or nothing. Pure apart from `s`. */
export function orphanStep(d: Omit<OrphanWatchDeps, 'intervalMs' | 'now' | 'log' | 'stop'>, s: OrphanState, now: number): { stop?: string; note?: string } {
  const owner = d.lockPid();
  if (owner !== null && owner !== d.selfPid && d.alive(owner)) return { stop: `host.json now names pid ${owner}; another host owns this data folder` };
  const gone = d.ppid() !== d.startPpid && d.fullClients() === 0;
  if (!gone) { s.goneSince = null; s.idleSince = null; s.lastNote = null; return {}; }
  s.goneSince ??= now;
  if (d.oldDesktopKnocked()) return { stop: 'an older version of the app is trying to connect; it cannot adopt this host' };
  const work = d.busy();
  if (work.length > 0) {
    s.idleSince = null;
    if (now - s.goneSince >= d.capMs && (s.lastNote === null || now - s.lastNote >= d.capNoteMs)) {
      s.lastNote = now;
      return { note: `running without a window for ${Math.floor((now - s.goneSince) / 3_600_000)} h: ${work.join(', ')}` };
    }
    return {};
  }
  s.idleSince ??= now;
  return now - s.idleSince >= d.graceMs ? { stop: `the desktop is gone and no work has run for ${Math.round(d.graceMs / 1000)} s` } : {};
}

export function startOrphanWatch(d: OrphanWatchDeps): () => void {
  const s = freshOrphanState();
  let done = false;
  const timer = setInterval(() => {
    if (done) return;
    const r = orphanStep(d, s, d.now());
    if (r.note) d.log(r.note);
    if (!r.stop) return;
    done = true;
    clearInterval(timer);
    d.log(`stopping: ${r.stop}`);
    d.stop(r.stop);
  }, d.intervalMs);
  timer.unref?.();
  return () => { done = true; clearInterval(timer); };
}
