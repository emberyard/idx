/**
 * IDX-747: one window a CLI reported. `usedPct` is 0–100 when the CLI gives a fraction of a plan window.
 * `used` / `limit` are for a counted cap (requests, credits) when the CLI gives those instead.
 */
export interface UsageWindow {
  readonly name: string;
  /** Stable id stored on the account. Falls back to a slug of `name`. */
  readonly id?: string;
  readonly usedPct?: number;
  readonly used?: number;
  readonly limit?: number;
  /** IDX-1267: money or credits left when there is no cap to measure against (a prepaid API balance). */
  readonly left?: number;
  readonly resetsAt?: number;
}

/** One CLI check. `quality` is `measured` when the numbers come from the CLI, `estimated` when IDX derived them. */
export interface UsageReading {
  readonly windows: readonly UsageWindow[];
  readonly plan?: string;
  readonly source: string;
  readonly measuredAt: number;
  readonly quality: 'measured' | 'estimated';
}

export type UsageReadResult = UsageReading[] | { error: string };

export interface CliRunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly error?: 'not-found' | 'own-home' | undefined;
}

/** Injected in tests. The default runs the real CLI with a hard timeout. */
export type CliRun = (bin: string, args: readonly string[], timeoutMs: number) => Promise<CliRunResult>;
