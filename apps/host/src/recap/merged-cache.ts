/*
 * IDX-1642: `session.mergedPrs` is asked by every window at start and again on a timer. This keeps one short-lived answer, shares one
 * computation between callers that ask at the same time, gives up after a time limit, and then answers with the last good value
 * (or the empty one). It never throws to the caller, and the work behind it runs in small steps (see `mergedChatsYielding`).
 */
export const MERGED_PRS = { ttlMs: 30_000, timeoutMs: 15_000 } as const;

export class SharedResult<T> {
  private value: T;
  private at = -Infinity;
  private inflight: Promise<T> | null = null;

  constructor(
    private readonly compute: (signal: AbortSignal) => Promise<T>,
    private readonly empty: T,
    private readonly now: () => number = Date.now,
    private readonly opts: { ttlMs: number; timeoutMs: number } = MERGED_PRS,
  ) { this.value = empty; }

  get(): Promise<T> {
    if (this.now() - this.at < this.opts.ttlMs) return Promise.resolve(this.value);
    if (this.inflight) return this.inflight;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((r) => { timer = setTimeout(() => { ctl.abort(); r('timeout'); }, this.opts.timeoutMs); });
    const run = this.compute(ctl.signal).then(
      (v) => { if (!ctl.signal.aborted) { this.value = v; this.at = this.now(); } return this.value; },
      () => this.value,
    );
    const p = Promise.race([run, timeout]).then((r) => (r === 'timeout' ? this.value : r)).finally(() => { clearTimeout(timer); this.inflight = null; });
    this.inflight = p;
    return p;
  }
}
