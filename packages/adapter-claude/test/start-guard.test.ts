import { describe, expect, it } from 'vitest';
import { ClaudeDriver } from '../src/driver.js';
import type { QueryFn } from '../src/transport.js';

/** A start whose first answer never comes, then fails once the driver has given up. The iterator ends when close() runs. */
function hangingQuery(): { query: QueryFn; rejectInit(err: Error): void } {
  let rejectInit: (err: Error) => void = () => undefined;
  const init = new Promise<never>((_, reject) => { rejectInit = reject; });
  let wake: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => { wake = resolve; });
  const query: QueryFn = () => ({
    [Symbol.asyncIterator]: async function* () { await closed; },
    initializationResult: () => init,
    close: () => { wake(); },
  }) as unknown as ReturnType<QueryFn>;
  return { query, rejectInit: (err) => rejectInit(err) };
}

describe('Claude start no-output guard', () => {
  it('a late failure of the first answer is not an unhandled rejection', async () => {
    const previous = process.env.IDX_START_NO_OUTPUT_MS;
    process.env.IDX_START_NO_OUTPUT_MS = '30';
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown): void => { unhandled.push(err); };
    process.on('unhandledRejection', onUnhandled);
    const { query, rejectInit } = hangingQuery();
    const driver = new ClaudeDriver({
      sessionId: 's1', claudeExecutable: '/bin/claude', baseEnv: {}, terminalOnlyCommands: [], pauseGraceMs: 1000, query,
    });
    try {
      await expect(driver.start({ cwd: '/tmp/proj', mode: 'ask', profileEnv: {} })).rejects.toThrow(/did not answer/);
      rejectInit(new Error('init closed'));
      await new Promise((r) => setTimeout(r, 40));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      if (previous === undefined) delete process.env.IDX_START_NO_OUTPUT_MS;
      else process.env.IDX_START_NO_OUTPUT_MS = previous;
    }
  });
});
