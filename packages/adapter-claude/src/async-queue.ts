/** Push-based AsyncIterable used as the SDK's streaming-input prompt. */
export class AsyncQueue<T> implements AsyncIterable<T> {
  #items: T[] = [];
  #waiters: Array<(r: IteratorResult<T, undefined>) => void> = [];
  #closed = false;

  get closed(): boolean { return this.#closed; }

  push(item: T): void {
    if (this.#closed) throw new Error('AsyncQueue is closed');
    const waiter = this.#waiters.shift();
    if (waiter) waiter({ value: item, done: false });
    else this.#items.push(item);
  }

  close(): void {
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<T, undefined> {
    return {
      next: (): Promise<IteratorResult<T, undefined>> => {
        if (this.#items.length > 0) return Promise.resolve({ value: this.#items.shift() as T, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => { this.#waiters.push(resolve); });
      },
      return: (): Promise<IteratorResult<T, undefined>> => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
