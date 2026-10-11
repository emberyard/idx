import type { Log } from '../log';

/** The slice of Electron's powerMonitor this needs (an EventEmitter in tests). */
export interface PowerLike {
  on(event: 'suspend' | 'resume', cb: () => void): unknown;
}

export interface SleepWakeDeps {
  power: PowerLike;
  supervisor: { suspend(): void; resume(): void };
  host: { revalidate(timeoutMs: number): Promise<boolean> };
  socketCheckMs: number;
  log: Log;
}

/**
 * IDX-49: the Mac sleeping must never cost the user their running chats. On sleep the host watchdog pauses (a
 * suspended host cannot answer pings, and that is not a hang); on wake it resumes after a grace period, and main's own
 * host socket is checked once and quietly replaced if it went dead. The host process is never stopped or restarted
 * for a sleep.
 */
export function wireSleepWake(d: SleepWakeDeps): void {
  d.power.on('suspend', () => { d.supervisor.suspend(); });
  d.power.on('resume', () => {
    d.supervisor.resume();
    void d.host.revalidate(d.socketCheckMs).then((ok) => {
      if (!ok) d.log('info', 'host socket did not answer after wake; reconnected');
    }, (err: unknown) => { d.log('warn', `host socket check after wake failed: ${String(err)}`); });
  });
}
