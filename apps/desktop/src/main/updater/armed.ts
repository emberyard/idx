import { UPDATE_READY } from '@idx/protocol/config-desktop';
import type { UpdateStatus } from '../../shared/bridge';

/**
 * IDX-1958: "When they finish". The wish is kept here, in the main process, so closing or reloading a window never loses it, and a newer download
 * only makes it wait. It ends when the install starts or the person presses Cancel.
 * It never cuts anything off: whatever never ends (a dev server, a repeating job) holds it, and `why` names it on the card.
 */
export function createArmedRestart(d: {
  status(): UpdateStatus;
  /** False while an install would be ignored (rollback, a question already open). */
  canInstall(): boolean;
  /** One label per thing a restart would cut off; throws when it cannot say. */
  working(): Promise<readonly string[]>;
  /** The person is using a window right now (typing, dictating): not this moment. */
  inUse(): boolean;
  install(opts?: { confirmed: true }): Promise<void>;
  changed(): void;
  log(message: string): void;
  pollMs: number;
  retryMs: number;
}) {
  let armed = false;
  let run = 0;
  let why: string | undefined;
  const say = (next: string | undefined): void => { if (next !== why) { why = next; d.changed(); } };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number, mine: number): void => { timer = setTimeout(() => { void tick(mine); }, ms); timer.unref?.(); };
  const tick = async (mine: number): Promise<void> => {
    const status = d.status();
    if (status.phase !== 'ready' || !d.canInstall()) { later(d.pollMs, mine); return; }
    // A restart that leaves the chats working cuts nothing: nothing to wait for, and main still asks if that changed.
    const keeps = status.keepsChats === true;
    let busy: readonly string[] | null = [];
    if (!keeps) { try { busy = await d.working(); } catch { busy = null; } }
    if (mine !== run) return;
    say(busy === null ? UPDATE_READY.cannotCheck : busy.length > 0 ? UPDATE_READY.held(busy) : undefined);
    if (busy === null || busy.length > 0) { later(busy === null ? d.retryMs : d.pollMs, mine); return; }
    if (d.status().phase !== 'ready' || !d.canInstall() || d.inUse()) { later(d.pollMs, mine); return; }
    armed = false;
    d.changed();
    d.log('the chats finished: restarting to update');
    try { await d.install(keeps ? undefined : { confirmed: true }); } catch (err) { d.log(`restart to update failed: ${String(err)}`); }
  };
  return {
    set(on: boolean): void {
      if (on === armed) return;
      armed = on;
      why = undefined;
      run += 1;
      clearTimeout(timer);
      d.changed();
      if (on) later(0, run);
    },
    /** The status as the windows see it. */
    mark: (s: UpdateStatus): UpdateStatus => (armed && s.phase === 'ready' ? { ...s, waiting: true, ...(why === undefined ? {} : { why }) } : s),
  };
}
