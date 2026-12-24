import { QUIT_GUARD } from '@idx/protocol/config-desktop';

/**
 * IDX-41: decides whether ⌘Q may go ahead. Quitting stops the host, which ends every running turn, so when chats are
 * working or waiting on the user they are asked first (like Terminal with running processes), Cancel being the default.
 * Ticket 385: a host that does not answer in time, or fails, is never read as "nothing is running": the user is asked
 * "could not check" instead. Only a host that is not running at all (`hostDown`) quits without asking.
 */
export async function mayQuit(d: {
  /** One label per chat that is working or waiting on the user. */
  working(): Promise<string[]>;
  /** The host connection is down: nothing runs, so nothing is asked. */
  hostDown?: () => boolean;
  ask(message: string, detail: string): Promise<boolean>;
  timeoutMs?: number;
  /** IDX-1604: detached jobs and agents that keep running after the quit (counted, never asked about on their own). A failure reads as none. */
  keeps?: () => Promise<string[]>;
  /** IDX-1958: the app's own schedules due soon, one title each: a quit means they do not run. A failure reads as none. */
  due?: () => Promise<string[]>;
  /** IDX-48: the same guard before "Restart to Update" explains a restart instead of a quit. */
  detail?: string;
}): Promise<boolean> {
  if (d.hostDown?.()) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), d.timeoutMs ?? QUIT_GUARD.checkTimeoutMs); });
  const titles = await Promise.race([d.working().catch(() => null), timeout]);
  clearTimeout(timer);
  if (titles === null) return d.ask(QUIT_GUARD.unknownMessage, [QUIT_GUARD.unknownDetail, '', d.detail ?? QUIT_GUARD.detail].join('\n'));
  const due = await (d.due?.() ?? Promise.resolve([] as string[])).catch(() => [] as string[]);
  const rows = [...titles, ...due.map(QUIT_GUARD.dueRow)];
  if (rows.length === 0) return true;
  const listed = rows.slice(0, QUIT_GUARD.maxListed).map((t) => `• ${t}`);
  const more = rows.length - listed.length;
  const keeps = await (d.keeps?.() ?? Promise.resolve([] as string[])).catch(() => [] as string[]);
  const keepsBlock = keeps.length === 0 ? [] : ['', QUIT_GUARD.keepsRunning(keeps.length)];
  const last = titles.length === 0 ? QUIT_GUARD.dueDetail : d.detail ?? QUIT_GUARD.detail;
  const detail = [...listed, ...(more > 0 ? [`and ${more} more`] : []), ...keepsBlock, '', last].join('\n');
  return d.ask(titles.length === 0 ? QUIT_GUARD.dueMessage : QUIT_GUARD.message(titles.length), detail);
}

/**
 * The quit question is in flight until it settles. A rejection still clears the flag, or later quits never ask.
 * `ok` is false when the person cancels or the question fails.
 */
export function noteQuitAnswer(confirm: Promise<boolean>, done: (ok: boolean) => void): void {
  void confirm.then((ok) => done(ok)).catch(() => done(false));
}

/**
 * ticket 1863: the person confirmed "Restart to update", so the quit that install causes must not ask a second time. Short lived, and cleared
 * when the install does not start or fails. An ordinary quit never sees it set.
 */
export function createInstallConsent(ttlMs: number = QUIT_GUARD.installConsentMs, now: () => number = Date.now) {
  let until = 0;
  return { grant: (): void => { until = now() + ttlMs; }, clear: (): void => { until = 0; }, active: (): boolean => now() < until };
}
export type InstallConsent = ReturnType<typeof createInstallConsent>;

/** The app's `before-quit` handler (IDX-41, ticket 385), with the one exception above. */
export function createBeforeQuit(d: {
  shutdownDone(): boolean;
  installConfirmed(): boolean;
  ask(): Promise<boolean>;
  flush(): void;
  quit(): void;
  setQuitting(): void;
  shutdown(): Promise<unknown>;
}): (event: { preventDefault(): void }) => void {
  let quitConfirmed = false;
  let quitAsking = false;
  return (event) => {
    if (d.shutdownDone()) { d.flush(); d.setQuitting(); return; }
    event.preventDefault();
    if (quitAsking) return;
    if (!quitConfirmed && !d.installConfirmed()) {
      quitAsking = true;
      noteQuitAnswer(d.ask(), (ok) => {
        quitAsking = false;
        if (ok) { quitConfirmed = true; d.flush(); d.quit(); }
      });
      return;
    }
    d.setQuitting();
    d.flush();
    void d.shutdown().finally(() => { d.quit(); });
  };
}
