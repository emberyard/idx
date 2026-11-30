import { describe, expect, it } from 'vitest';
import { UpstreamPool } from '../src/toolbox/stdio-client.js';

/**
 * IDX-1420: a tool server that closes its input (or exits) makes the next write fail with EPIPE. Before, that 'error' on stdin had no
 * listener, so it surfaced as an unhandled error (the flaky toolbox-service test, and a throw out of the host). Now the request fails
 * with the plain "stopped" reason and nothing is left unhandled.
 */
describe('toolbox stdio client: a server that closed its input', () => {
  it('a list fails with a plain error, no unhandled EPIPE', async () => {
    const unhandled: unknown[] = [];
    const onErr = (e: unknown): void => { unhandled.push(e); };
    process.on('uncaughtException', onErr);
    try {
      const pool = new UpstreamPool(3_000, 10_000);
      // Answers initialize, then closes its input and stays alive a moment, so the client's next writes hit a closed pipe.
      const server = `read line; printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"capabilities":{}}}'; exec 0<&-; sleep 1.5`;
      const spec = { id: 'x', command: '/bin/sh', args: ['-c', server], env: {}, secrets: [] };
      for (let i = 0; i < 3; i++) await expect(pool.list(spec)).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 200));
      pool.stop();
    } finally {
      process.off('uncaughtException', onErr);
    }
    expect(unhandled.filter((e) => (e as { code?: string }).code === 'EPIPE')).toEqual([]);
  });
});
