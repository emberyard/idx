import { NIGHTLY_CHANNEL, type NightlyInfo } from '@idx/protocol/config';
import { nightlyLabel } from '@idx/protocol/nightly-label';
import type { Log } from '../log';
import type { InstallConsent } from '../quit-guard';
import type { UpdaterController } from '../updater/updater';

type Status = ReturnType<UpdaterController['getStatus']>;

export interface NightlyUpdaterDeps {
  /** `readNightlyInfo` with the build main read at start. */
  info(): NightlyInfo;
  version(): string;
  startScript(action: 'update' | 'apply'): boolean;
  /** The native question, only when the window did not already ask. */
  confirm(button: string): Promise<boolean>;
  /** Shut down and start the app again: the new files are already on disk, so there is nothing for the script to swap. */
  restart(): void;
  consent: InstallConsent;
  /** IDX-1838: the build (full sha) that can go in place while the chats keep working; null = none. */
  keeps?: () => string | null;
  changed(s: Status): void;
  log: Log;
}

/**
 * IDX-1113: a script-built Nightly shows its staged build in the same quiet "Update ready" pill; one click runs the update script's `--apply`.
 * Ticket 1863: files replaced under the open app read as "you are running an older build", and the click restarts.
 */
export function createNightlyUpdater(d: NightlyUpdaterDeps) {
  let launchError: { why: string; at: number } | null = null; // IDX-1636
  let lastKey: string | null = null;
  let lastFailedAt: number | undefined;

  const ready = () => {
    const i = d.info();
    // A staged build newer than the disk wins: applying it restarts too.
    const b = i.staged ?? i.swapped;
    if (!b) return null;
    const label = nightlyLabel({ builtAt: b.builtAt, buildOfDay: b.buildOfDay, baseVersion: b.baseVersion, sha: b.sha, prCount: b.prs?.length });
    // IDX-1363: a Restart that did not install shows why (from the update script), with "Try again".
    return { sha: b.sha.slice(0, 9), keepsChats: d.keeps?.() === b.sha, label, restartOnly: !i.staged, ...(i.staged && i.applyFailed ? { applyError: i.applyFailed.why, failedAt: i.applyFailed.at } : {}) };
  };

  const getStatus = (): Status => {
    const st = ready();
    if (!st) return { phase: 'current', version: d.version(), checkedAt: Date.now() };
    const err = st.applyError ?? launchError?.why;
    // IDX-1630: the build is named by date and build of the day; the commit id is detail only.
    return { phase: 'ready', version: st.label.title, notes: [st.label.changes, st.label.detail].filter((x): x is string => !!x), ...(st.restartOnly ? { restartOnly: true } : {}), ...(st.keepsChats ? { keepsChats: true } : {}), ...(err ? { applyError: err, failedAt: st.failedAt ?? launchError?.at ?? 0 } : {}) };
  };

  const checkNow = (): boolean => d.startScript('update');

  return {
    getStatus,
    canInstall: (): boolean => ready() !== null,
    checkNow,
    check: (): void => { checkNow(); },
    // IDX-1636: the click is logged; `confirmed` = the window's own guard already asked (no native box); a script that cannot start is shown on the card, never silent.
    install: async (opts?: { confirmed?: boolean }): Promise<void> => {
      const st = ready();
      d.log('info', `nightly restart requested (confirmed=${opts?.confirmed === true}, staged=${st?.sha ?? 'none'})`);
      if (opts?.confirmed !== true && !(await d.confirm(NIGHTLY_CHANNEL.words.updateNow))) { d.log('info', 'nightly restart declined (chats running)'); return; }
      if (st?.restartOnly) { d.log('info', 'nightly files already replaced: restarting'); d.restart(); return; }
      d.consent.grant();
      const started = d.startScript('apply');
      d.log(started ? 'info' : 'error', started ? 'nightly update script started' : 'nightly update script could not start (no repo or scripts/nightly/update.mjs)');
      launchError = started ? null : { why: NIGHTLY_CHANNEL.words.applyNoScript, at: Date.now() };
      if (!started) { d.consent.clear(); d.changed(getStatus()); }
    },
    skip: (): void => undefined,
    /** The timer's look: tells the windows when a build is staged, swapped in, or refused, and drops the consent of a refused install. */
    poll: (): void => {
      const s = ready();
      if (s?.failedAt !== undefined && s.failedAt !== lastFailedAt) d.consent.clear();
      lastFailedAt = s?.failedAt;
      const key = s ? `${s.sha}:${s.restartOnly}:${s.keepsChats}:${s.failedAt ?? ''}` : null;
      if (key !== lastKey) { lastKey = key; d.changed(getStatus()); }
    },
  };
}
