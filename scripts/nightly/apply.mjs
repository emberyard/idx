// IDX-1363: installing a staged Nightly over a running one, step by step, so the owner is never left with a closed app.
//
//   requested → quit asked → quit seen after N ms (polling, capped) → swapped → reopened pid
//
// - "Nightly is open" is the installed app's main process only (process-match.mjs): never this updater, the host or an MCP bridge.
// - The app is asked to quit, then polled every `pollMs` up to `quitCapMs`. The app's own quit is bounded at about 5 s (the
//   desktop's HOST_STOP_GRACE_MS, which covers the host's 2 s chat stop + 1.5 s kill grace), plus saving window state; the cap
//   is 30 s, six times that.
// - Not quit by the cap: nothing is moved, the app stays open, the reason goes to apply-result.json for the banner. The
//   updater then keeps watching for `lateWatchMs`: if the app quits later (the owner answered its question), the update is
//   applied then and the app reopened.
// - The swap is reversible until it is done: a failure puts the running build back and reopens it.
// - Whenever the app was open (or the app asked for the update), it is open again at the end: the new build on success, the
//   old one otherwise.
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export const APPLY = {
  quitCapMs: 30_000,
  pollMs: 250,
  lateWatchMs: 10 * 60_000,
  latePollMs: 1000,
  reopenCapMs: 20_000,
};

export const WHY = {
  didNotQuit: (s) => `Nightly did not close within ${s} s, so nothing was changed. A chat may be running, or Nightly asked a question.`,
  swapFailed: (err) => `The new build could not be put in place (${err}). The previous build was put back.`,
  reopenFailed: 'Nightly was updated but did not reopen by itself. Open it from Applications.',
};

/**
 * Moves `staged` into `installed`, keeping the running build in `previous`. Every step before the last can be undone by
 * `restore()`. `failAt` (tests only) throws after the named step.
 */
export function bundleSwap({ installed, staged, previous, scratch, moveAway, failAt, onDone }) {
  const hold = join(scratch, `swap-old-${Date.now()}.app`);
  let oldAt = null; let placed = false;
  const step = (name) => { if (failAt === name) throw new Error(`injected failure after ${name}`); };
  return {
    swap() {
      if (!existsSync(staged)) throw new Error('the staged build is missing');
      if (existsSync(installed)) { renameSync(installed, hold); oldAt = hold; }
      step('hold');
      renameSync(staged, installed); placed = true;
      step('place');
      if (oldAt) { moveAway(previous); renameSync(hold, previous); oldAt = previous; }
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
 * d: { sha, listApp() -> [{pid, kind, args}], requestQuit(), sleep(ms), now(), swap(), restore(), open(), log(action, fields),
 *      result({ ok, why }), reopen: boolean, limits?: partial APPLY }
 * Returns { ok, how, why?, reopenedPid? }.
 */
export async function applyStaged(d) {
  const L = { ...APPLY, ...(d.limits ?? {}) };
  const appPids = () => d.listApp().filter((p) => p.kind === 'app').map((p) => p.pid);
  const procs = d.listApp();
  const before = procs.filter((p) => p.kind === 'app').map((p) => p.pid);
  const ignored = procs.filter((p) => p.kind !== 'app').map((p) => `${p.pid}:${p.kind}`).join(',');
  const wasOpen = before.length > 0;
  d.log('apply-requested', { sha: d.sha, open: before.join(',') || 'no', ignored });

  let how = wasOpen ? 'restart' : 'closed';
  if (wasOpen) {
    d.requestQuit();
    const t0 = d.now();
    let gone = false;
    while (d.now() - t0 < L.quitCapMs) {
      await d.sleep(L.pollMs);
      if (appPids().length === 0) { gone = true; break; }
    }
    if (gone) d.log('apply-quit-seen', { sha: d.sha, after: `${d.now() - t0}ms` });
    else {
      const why = WHY.didNotQuit(Math.round(L.quitCapMs / 1000));
      d.log('apply-refused', { sha: d.sha, why, still: appPids().join(',') });
      d.result({ ok: false, why });
      // Wait for a later quit (the owner answered a question): apply at that safe moment.
      const t1 = d.now();
      while (!gone && d.now() - t1 < L.lateWatchMs) {
        await d.sleep(L.latePollMs);
        if (appPids().length === 0) gone = true;
      }
      if (!gone) { d.log('apply-gave-up', { sha: d.sha, why: 'Nightly stayed open; the staged build applies at the next idle moment' }); return { ok: false, how: 'refused', why }; }
      how = 'after-quit';
      d.log('apply-quit-seen', { sha: d.sha, after: `${d.now() - t0}ms`, late: 'yes' });
    }
  }

  let ok = true; let why;
  try {
    d.swap();
    d.log('apply-swapped', { sha: d.sha });
  } catch (err) {
    ok = false;
    why = WHY.swapFailed(String(err?.message ?? err));
    d.log('apply-failed', { sha: d.sha, why });
    try { d.restore(); d.log('apply-restored', { sha: d.sha }); } catch (e) { d.log('apply-restore-failed', { sha: d.sha, why: String(e?.message ?? e) }); }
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
  d.result(ok ? { ok: true, ...(why ? { why } : {}) } : { ok: false, why });
  return { ok, how: ok ? how : 'failed', ...(why ? { why } : {}), ...(reopenedPid ? { reopenedPid } : {}) };
}
