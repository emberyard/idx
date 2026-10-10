export class Backoff {
  private attempt = 0;
  constructor(private readonly baseMs: number, private readonly maxMs: number) {}
  next(): number {
    const delay = Math.min(this.maxMs, this.baseMs * 2 ** this.attempt);
    this.attempt += 1;
    return delay;
  }
  reset(): void {
    this.attempt = 0;
  }
  get attempts(): number {
    return this.attempt;
  }
}
