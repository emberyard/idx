// IDX-1363: installing a staged Nightly over a running one, step by step, so the owner is never left with a closed app.
//
//   requested → quit asked → quit seen after N ms (polling, capped) → still closed? → swapped → reopened pid
//
// - "Nightly is open" is the installed app's main process only (process-match.mjs): never this updater, the host or an MCP bridge.
// - The app is asked to quit, then polled every `pollMs` up to `quitCapMs`. The app's own quit is bounded at about 5 s (the
//   desktop's HOST_STOP_GRACE_MS, which covers the host's 2 s chat stop + 1.5 s kill grace), plus saving window state; the cap
//   is 30 s, six times that.
// - The quit request itself can fail (macOS refuses the Apple event): that is its own reason, not "a chat may be running".
// - Not quit by the cap: nothing is moved, the app stays open, the reason goes to apply-result.json for the banner. The
//   updater then keeps watching for `lateWatchMs`: if the app quits later (the owner answered its question), the update is
//   applied then and the app reopened. "Try again" during that watch reaches this updater through a retry marker (the second
//   run cannot take the lock): it asks the app to quit again.
// - Right before the first rename the app must still be closed; if it came back, nothing moves.
// - The swap is reversible until it is done: a failure puts the running build back and reopens it. A crash between renames is
//   repaired by `repairHalfSwap` at the next start.
// - Whenever the app was open (or the app asked for the update), it is open again at the end: the new build on success, the
//   old one otherwise.
// - Banner text is plain words; raw errors and paths go to the log only.
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { buildRef } from './build-number.mjs';

export const APPLY = {
  quitCapMs: 30_000,
  pollMs: 250,
  lateWatchMs: 10 * 60_000,
  latePollMs: 1000,
  reopenCapMs: 20_000,
};

/** What the owner reads on the update pill. No paths, no raw errors (those are in nightly.log). */
export const WHY = {
  didNotQuit: (s) => `Nightly did not close within ${s} s, so nothing was changed. A chat may be running, or Nightly asked a question.`,
  quitRequestFailed: 'Nightly could not be asked to close (macOS did not deliver the request), so nothing was changed.',
  cameBack: 'Nightly opened again before the update was put in place, so nothing was changed.',
  swapFailed: 'The new build could not be put in place. The previous build was put back.',
  restoreFailed: 'The update failed part way and Nightly may be missing from Applications. The previous build is kept in Nightly’s update folder and is put back the next time the updater runs.',
  reopenFailed: 'Nightly was updated but did not reopen by itself. Open it from Applications.',
};

/**
 * Leftovers of an interrupted swap (`swap-old-<ms>.app`, the build that was running) or rollback (`swap-rb-<ms>.app`, and the
 * older `swap-<ms>.app`, the build that was installed) in the cache folder, newest first.
 */
export function swapLeftovers(scratch) {
  let names = [];
  try { names = readdirSync(scratch); } catch { return []; }
  const at = (n) => Number(/(\d+)\.app$/.exec(n)[1]);
  return names.filter((n) => /^swap-(?:old-|rb-)?\d+\.app$/.test(n)).sort((a, b) => at(b) - at(a))
    .map((n) => ({ path: join(scratch, n), name: n, kind: n.startsWith('swap-old-') ? 'apply' : 'rollback' }));
}

/**
 * Moves `staged` into `installed`, keeping the running build in `previous`. Every step before the last can be undone by
 * `restore()`. `failAt` (tests only) throws after the named step; `crashAt` (tests only) stops there without any undo, as a
 * killed process would.
 */
export function bundleSwap({ installed, staged, previous, scratch, moveAway, failAt, crashAt, onDone }) {
  const hold = join(scratch, `swap-old-${Date.now()}.app`);
  let oldAt = null; let placed = false;
  const step = (name) => {
    if (crashAt === name) { const e = new Error(`simulated crash after ${name}`); e.crash = true; throw e; }
    if (failAt === name) throw new Error(`injected failure after ${name}`);
  };
  return {
    hold,
    swap() {
      if (!existsSync(staged)) throw new Error('the staged build is missing');
      if (existsSync(installed)) { renameSync(installed, hold); oldAt = hold; }
      step('hold');
      renameSync(staged, installed); placed = true;
      step('place');
      if (oldAt) { moveAway(previous); step('drop-previous'); renameSync(hold, previous); oldAt = previous; }
      step('keep-previous');
      onDone?.();
    },
    /** Puts the build that was running back in place (the staged one goes back to `staged`). */
    restore() {
      if (placed && existsSync(installed)) { renameSync(installed, staged); placed = false; }
      if (oldAt && existsSync(oldAt)) { renameSync(oldAt, installed); oldAt = null; }
    },
  };
}

/**
 * U-2: run at start, under the lock, before anything else (and `--rollback` runs it first, so it never picks a leftover).
 * An interrupted swap or rollback leaves the build that was installed in a `swap-*.app` leftover. For each, newest first:
 * - the app folder is missing: the leftover goes back to it;
 * - an apply leftover while the staged folder is empty (crash after the new build was placed): undo it, so the folders match
 *   the manifest again (installed = old, staged = new);
 * - a rollback leftover while the previous folder is empty (crash after the previous build was placed): undo it the same way
 *   (installed = current, previous = the one before);
 * - otherwise it is a stray: moved away.
 * A swap that finished but whose manifest was not written is fixed by `manifestAfterCrash`. Returns what was done, for the log.
 */
export function repairHalfSwap({ installed, staged, previous, scratch, moveAway }) {
  const done = [];
  for (const l of swapLeftovers(scratch)) {
    if (!existsSync(installed)) { renameSync(l.path, installed); done.push(`restored ${l.name}`); continue; }
    const back = l.kind === 'apply' ? staged : previous;
    if (done.length === 0 && !existsSync(back)) {
      renameSync(installed, back);
      renameSync(l.path, installed);
      done.push(`undid a half ${l.kind === 'apply' ? 'update' : 'rollback'} (${l.name})`);
      continue;
    }
    moveAway(l.path);
    done.push(`removed stray ${l.name}`);
  }
  return done;
}

/**
 * The swap finished (new build installed, previous kept) but the manifest write did not: the installed build's own info names
 * the staged sha. Returns the manifest `install()` would have written, or null when nothing needs fixing.
 */
export function manifestAfterCrash(m, installedInfo) {
  if (!m || !installedInfo?.sha || installedInfo.sha === m.sha || installedInfo.sha !== m.staged?.sha) return null;
  const previous = m.sha ? buildRef({ ...m, prs: m.prs ?? [] }) : (m.previous ?? null);
  return { schema: 1, sha: installedInfo.sha, short: installedInfo.sha.slice(0, 9), builtAt: installedInfo.builtAt, ...buildRef({ sha: installedInfo.sha, builtAt: installedInfo.builtAt, buildOfDay: installedInfo.buildOfDay, baseVersion: installedInfo.baseVersion }), protocolVersion: installedInfo.protocolVersion, prs: installedInfo.prs ?? [], previous, staged: null, phone: m.phone ?? null };
}

/**
 * d: { sha, listApp() -> [{pid, kind, args}], requestQuit() -> { ok, detail? }, retryRequested() -> boolean, sleep(ms), now(),
 *      swap(), restore(), repair() -> string[], open(), log(action, fields), result({ ok, why }), reopen: boolean,
 *      surface: boolean (the owner asked: write the outcome for the banner), limits?: partial APPLY }
 * Returns { ok, how, why?, reopenedPid? }.
 */
export async function applyStaged(d) {
  const L = { ...APPLY, ...(d.limits ?? {}) };
  const appPids = () => d.listApp().filter((p) => p.kind === 'app').map((p) => p.pid);
  const result = (r) => { if (d.surface) d.result(r); };
  const procs = d.listApp();
  const before = procs.filter((p) => p.kind === 'app').map((p) => p.pid);
  const ignored = procs.filter((p) => p.kind !== 'app').map((p) => `${p.pid}:${p.kind}`).join(',');
  const wasOpen = before.length > 0;
  d.log('apply-requested', { sha: d.sha, open: before.join(',') || 'no', ignored });
  d.retryRequested?.(); // a marker left before this run started is already answered by this run

  let how = wasOpen ? 'restart' : 'closed';
  if (wasOpen) {
    const ask = () => {
      const q = d.requestQuit() ?? { ok: true };
      if (!q.ok) d.log('apply-quit-request-failed', { sha: d.sha, detail: q.detail ?? '' });
      return q.ok;
    };
    let asked = ask();
    const t0 = d.now();
    let gone = false;
    while (d.now() - t0 < L.quitCapMs) {
      await d.sleep(L.pollMs);
      if (appPids().length === 0) { gone = true; break; }
    }
    if (gone) d.log('apply-quit-seen', { sha: d.sha, after: `${d.now() - t0}ms` });
    else {
      const why = asked ? WHY.didNotQuit(Math.round(L.quitCapMs / 1000)) : WHY.quitRequestFailed;
      d.log('apply-refused', { sha: d.sha, why, still: appPids().join(',') });
      result({ ok: false, why });
      // Wait for a later quit (the owner answered a question): apply at that safe moment. "Try again" asks again.
      let t1 = d.now();
      while (!gone && d.now() - t1 < L.lateWatchMs) {
        await d.sleep(L.latePollMs);
        if (appPids().length === 0) { gone = true; break; }
        if (d.retryRequested?.()) {
          d.log('apply-retry', { sha: d.sha, why: 'Try again while waiting: asking Nightly to close again' });
          asked = ask();
          if (!asked) result({ ok: false, why: WHY.quitRequestFailed });
          t1 = d.now();
        }
      }
      if (!gone) { d.log('apply-gave-up', { sha: d.sha, why: 'Nightly stayed open; the staged build applies at the next idle moment' }); return { ok: false, how: 'refused', why }; }
      how = 'after-quit';
      d.log('apply-quit-seen', { sha: d.sha, after: `${d.now() - t0}ms`, late: 'yes' });
    }
  }

  // U-9: the app may have been opened again since the quit was seen; never move a bundle under a running app.
  const back = appPids();
  if (back.length > 0) {
    d.log('apply-aborted', { sha: d.sha, why: 'Nightly is running again; nothing was moved', pids: back.join(',') });
    result({ ok: false, why: WHY.cameBack });
    return { ok: false, how: 'aborted', why: WHY.cameBack };
  }

  let ok = true; let why;
  try {
    d.swap();
    d.log('apply-swapped', { sha: d.sha });
  } catch (err) {
    ok = false;
    d.log('apply-failed', { sha: d.sha, error: String(err?.message ?? err).replace(/\s+/g, ' ') });
    try {
      d.restore();
      d.log('apply-restored', { sha: d.sha });
      why = WHY.swapFailed;
    } catch (e) {
      d.log('apply-restore-failed', { sha: d.sha, error: String(e?.message ?? e).replace(/\s+/g, ' ') });
      // One more try with the start-up repair; say only what is true afterwards.
      let fixed = [];
      try { fixed = d.repair?.() ?? []; } catch (e2) { d.log('apply-repair-failed', { sha: d.sha, error: String(e2?.message ?? e2).replace(/\s+/g, ' ') }); }
      if (fixed.length) { d.log('apply-repaired', { sha: d.sha, done: fixed.join('; ') }); why = WHY.swapFailed; } else why = WHY.restoreFailed;
    }
  }

  let reopenedPid;
  if (wasOpen || d.reopen) {
    d.open();
    const t2 = d.now();
    while (d.now() - t2 < L.reopenCapMs) {
      const p = appPids();
      if (p.length) { reopenedPid = p[0]; break; }
      await d.sleep(L.pollMs);
    }
    if (reopenedPid) d.log('apply-reopened', { sha: d.sha, pid: reopenedPid, build: ok ? 'new' : 'previous' });
    else { d.log('apply-reopen-failed', { sha: d.sha }); if (ok) why = WHY.reopenFailed; }
  }
  result(ok ? { ok: true, ...(why ? { why } : {}) } : { ok: false, why });
  return { ok, how: ok ? how : 'failed', ...(why ? { why } : {}), ...(reopenedPid ? { reopenedPid } : {}) };
}
