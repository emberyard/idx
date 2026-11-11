/** The slice of Electron's powerMonitor this needs. */
export interface ReachPower {
  on(event: 'suspend' | 'resume', cb: () => void): unknown;
}

/**
 * IDX-1185 L8: powerMonitor suspend and resume. The host stamps "offline since" and tells phones;
 * on resume the host clears that and main's existing wake path reconnects the host socket.
 * https://www.electronjs.org/docs/latest/api/power-monitor — events `suspend` and `resume`.
 */
export function bindSleepNotice(power: ReachPower, tell: (asleep: boolean) => void): void {
  power.on('suspend', () => tell(true));
  power.on('resume', () => tell(false));
}
