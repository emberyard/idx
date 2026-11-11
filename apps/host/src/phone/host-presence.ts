import { REACH } from '@idx/protocol/config';

/** What phones receive (`phone.reach`) and what `phone.reach` answers. */
export interface ReachNote { asleep: boolean; offlineSince: number | null; text: string | null }

export interface HostPresenceDeps {
  now(): number;
  /** Use anywhere, as stored. Absent is off. */
  useAnywhere(): boolean | undefined;
  /** Pushed to paired phones. */
  broadcast(note: ReachNote): void;
  /** Pushed to desktop main so it holds or drops the idle-sleep blocker. */
  tellMain(useAnywhere: boolean): void;
}

/**
 * IDX-1185 L8: the Mac's sleep, as the phones hear it. Desktop main reports suspend and resume through `time.presence`
 * (`asleep`). The first asleep sample stamps `offlineSince`; resume clears it. The text is `REACH.copy`.
 * Use anywhere is reported to main whenever it is asked and whenever the stored value changes.
 */
export class HostPresence {
  private asleep = false;
  private offlineSince: number | null = null;

  constructor(private readonly d: HostPresenceDeps) {}

  /** A presence sample from desktop main (suspend sets `asleep`, resume clears it). */
  note(sample: { asleep: boolean }): void {
    if (sample.asleep === this.asleep) return;
    this.asleep = sample.asleep;
    this.offlineSince = sample.asleep ? this.d.now() : null;
    this.d.broadcast(this.snapshot());
  }

  /** The stored setting changed, or main just connected. */
  publishSetting(): void {
    this.d.tellMain(this.d.useAnywhere() === true);
  }

  snapshot(): ReachNote {
    if (!this.asleep || this.offlineSince === null) return { asleep: false, offlineSince: null, text: null };
    const d = new Date(this.offlineSince);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return { asleep: true, offlineSince: this.offlineSince, text: `${REACH.copy.wentToSleep}. ${REACH.copy.offlineSince(`${hh}:${mm}`)}` };
  }
}
